// Browser session wiring: signaling + peer pairs + durable messaging + file
// transfers. The Svelte shell talks to this controller; protocol and storage
// rules stay in the headless modules.

import { checkPersistence, dismissNotice, shouldShowNotice } from "./storage-persistence.ts";
import { LINK_STUCK_MS } from "./link-trouble.ts";
import { SignalingClient, type PinChangeResult, type PinEntry, type SignalingState } from "./signaling.ts";
import { didCreate } from "./recent-rooms.ts";
import {
  PeerPair,
  classifyRelay,
  pairRestartDelay,
  type ChannelState,
  LINK_OPEN_TIMEOUT_CAP_MS,
  LINK_OPEN_TIMEOUT_MS,
  DEPARTED_GRACE_MS,
  SEND_WAIT_MS,
} from "./peer.ts";
import { PROTOCOL_VERSION, ROOM_NAME_MAX, validFileLimit, validRoomName, type PeerInfo } from "@protocol";
import { cleanText } from "./rooms-wire.ts";
import { DeviceIdentity } from "./device-identity.ts";
import { deleteDB } from "idb";
import { DB_NAME, openLanChatDB, type OpenDbOptions } from "./db.ts";
import { changeLock, hasLock, vaultFor } from "./history-vault.ts";
import { SealedFileStore } from "./file-store-sealed.ts";
import { eraseNotes, openNotesWith, sealNotes } from "./notes-db.ts";
import { IdbChatStorage } from "./idb-storage.ts";
import type {
  ChatStorage,
  Conversation,
  CustomSticker,
  FileRecord,
  GroupRecord,
  MessageRecord,
  StatusRecord,
} from "./storage.ts";
import { Messenger, type RemotePeer } from "./messaging.ts";
import { apiBase, loadAdminToken } from "./admin-api.ts";
import { fileLimits, isPhone, type FileLimits } from "./device.ts";
import { createFileStore, sweepFiles, type FileStore } from "./file-store.ts";
import {
  FileTransferManager,
  TRANSFER_HIGH_WATER,
  type FileSource,
} from "./files.ts";
import { GroupManager } from "./groups.ts";
import { GroupFileManager } from "./group-files.ts";
import { StatusManager } from "./status.ts";
import { DataControls, downloadJSON } from "./data-controls.ts";
import { note, type SessionSnapshot } from "./diagnostics.ts";
import { loadProfile, randomId, saveProfile, updateProfile, type Profile } from "./profile.ts";
import { RoomAnnouncements, type Announcement } from "./room-announce.ts";
import { MAX_CUSTOM_STICKERS, makeStickerData } from "./stickers.ts";
import { planImport, readHistoryText, type HistoryBundle } from "./history.ts";
import {
  MoveReceiver,
  MoveSender,
  isMoveFrame,
  parseMoveFrame,
} from "./move.ts";
import type { ImportResult } from "./storage.ts";
import { conversationIdFor, type Sticker } from "./wire.ts";

export { PROTOCOL_VERSION, RECONNECT_WINDOW_MS } from "./signaling.ts";
export type {
  SignalingState,
  ChannelState,
  PeerInfo,
  Conversation,
  MessageRecord,
  FileRecord,
  GroupRecord,
  StatusRecord,
  RemotePeer,
  Announcement,
};

/** Room controls state from the signaling server. */
export interface RoomControlsState {
  /** Session id of the owner, or null while the owner is away. */
  owner: string | null;
  locked: boolean;
  passcode: boolean;
  /** The name the owner set for the nearby-rooms list, or null for the default. */
  name: string | null;
  /** True while the room is listed to people on this server. */
  visible: boolean;
  /** Everyone the server says has joined, connected or not. */
  members: { pid: string; nick: string }[];
  /** Profile ids the owner removed. */
  removed: string[];
  /** Whether this server offers the nearby-rooms list; false for an older server or when the operator turned it off. */
  discovery: boolean;
  /** The admin's file size limit in bytes, or null for none. */
  maxFileBytes: number | null;
}

const NO_CONTROLS: RoomControlsState = { owner: null, locked: false, passcode: false, name: null, visible: false, discovery: false, maxFileBytes: null, members: [], removed: [] };

export interface SessionEvents {
  onChange?: () => void;
  onStorageError?: (operation: string, error: unknown) => void;
  onNotice?: (text: string) => void;
}

export interface SessionOptions {
  profile?: Profile;
  storage?: ChatStorage;
  openDb?: OpenDbOptions;
  events?: SessionEvents;
  /** Test seams: a fake signaling client and RTCPeerConnection factory. */
  signaling?: SignalingClient;
  pcFactory?: (config: RTCConfiguration) => RTCPeerConnection;
}

export class LanChatSession {
  /** Disk storage for large received files, where the browser has it. */
  fileStore: FileStore | undefined;
  /** An app lock is on for this browser. */
  lockEnabled = false;
  /** Set while the app waits for the passphrase: try one, and hear whether it was right. */
  unlock: ((passphrase: string) => Promise<boolean>) | null = null;
  private db: Awaited<ReturnType<typeof openLanChatDB>> | null = null;
  readonly phone: boolean;
  readonly signaling: SignalingClient;
  profile: Profile;
  storage: ChatStorage | null;
  identity?: DeviceIdentity;
  readonly identityProblems = new Map<string, string>();
  private readonly authenticated = new WeakSet<PeerPair>();
  messenger: Messenger | null = null;
  files: FileTransferManager | null = null;
  groupManager: GroupManager | null = null;
  groupFiles: GroupFileManager | null = null;
  statusManager: StatusManager | null = null;
  controls: DataControls | null = null;
  announcements: RoomAnnouncements | null = null;
  roomState: RoomControlsState = NO_CONTROLS;
  /** People asking to join this room that no member has answered yet (0.6). */
  joinRequests: { id: string; nick: string }[] = [];
  /** The person's custom stickers (kept across rooms, like the profile). */
  stickers: CustomSticker[] = [];
  /** History move from this device (old device), if one is offered. */
  moveSender: MoveSender | null = null;
  /** History move to this device (new device), if one is expected. */
  moveReceiver: MoveReceiver | null = null;

  phase: SignalingState = "idle";
  /** Signaling URL of the current room (also where the certificate is served). */
  serverUrl = "";
  stateDetail = "";
  self: { id: string; nick: string } | null = null;
  room = "";
  peers: PeerInfo[] = [];
  channelStates: Record<string, ChannelState> = {};
  /** `room` is set on a PIN error: the room to offer again. */
  error: { code: string; message: string; room?: string } | null = null;
  taken = "";
  log: string[] = [];
  storageWarning = "";
  /** Whether the browser promised to keep our data; null until asked, or if it cannot say. */
  storagePersisted: boolean | null = null;
  /** The browser said no and the person has used the app a few times: tell them (App shows it). */
  storageNoticeDue = false;
  offers: FileRecord[] = [];

  private readonly pairs = new Map<string, PeerPair>();
  /**
   * Everything in the app files a person under their profile id, which stays
   * the same when a connection to the server is lost and made again. The
   * server's own connection ids are used only to address its frames.
   */
  private sigOf = new Map<string, string>();
  private keyOf = new Map<string, string>();
  /** The server's id for the room owner, as last sent. */
  private ownerSig: string | null = null;
  /** The server's id for this connection. */
  private selfSig = "";
  /** People on the server's list at the last update of this connection. */
  private rosterKeys = new Set<string>();
  /** Running for people the server has stopped listing while the link to them is still open. */
  private readonly departures = new Map<string, ReturnType<typeof setTimeout>>();
  /** Pending re-creation of pairs whose connection failed, by peer id. */
  private readonly restartTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly restartAttempts = new Map<string, number>();
  private readonly openingTimers = new Map<PeerPair, ReturnType<typeof setTimeout>>();
  private readonly stuckTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** People whose direct link has not opened for a while, so the screen can say what to try. */
  stuckLinks: Record<string, true> = {};
  private readonly pcFactory: ((config: RTCConfiguration) => RTCPeerConnection) | undefined;
  private readonly events: SessionEvents;
  private readonly openDbOptions: OpenDbOptions;
  private dbReady: Promise<void> | null = null;
  private roomReady: Promise<void> = Promise.resolve();
  /** The room being rejoined after a refresh, if any. */
  private resumedRoom = "";

  constructor(options: SessionOptions = {}) {
    this.signaling = options.signaling ?? new SignalingClient();
    this.pcFactory = options.pcFactory;
    this.profile = options.profile ?? loadProfile();
    this.storage = options.storage ?? null;
    this.openDbOptions = options.openDb ?? {};
    this.events = options.events ?? {};
    this.fileStore = createFileStore();
    this.phone = typeof navigator !== "undefined" && isPhone(navigator);
    this.wireSignaling();
  }

  /** Turn the app lock on, change its passphrase, or (null) turn it off. */
  async setLock(current: string | null, next: string | null): Promise<void> {
    if (!this.db) throw new Error("Local storage is not available.");
    if (next !== null && !this.lockEnabled) {
      // A lock over readable leftovers from an older version would promise too much.
      await sealNotes();
      const left = this.fileStore instanceof SealedFileStore ? await this.sealDisk(this.fileStore) : 0;
      if (left) {
        throw new Error(`${left} large ${left === 1 ? "file" : "files"} from an older version could not be encrypted, so the lock would not protect ${left === 1 ? "it" : "them"}. Free some space on this device, or remove large files under Files, then try again.`);
      }
    }
    await changeLock(this.db, current, next);
    this.lockEnabled = next !== null;
    this.emit();
  }

  /** Another tab may have changed the lock. */
  async refreshLock(): Promise<void> {
    if (!this.db) return;
    this.lockEnabled = await hasLock(this.db);
    this.emit();
  }

  /** For a forgotten passphrase: remove what it protects. Nothing can open it. */
  async eraseLocked(): Promise<void> {
    await this.fileStore?.list().then((ids) => Promise.all(ids.map((id) => this.fileStore!.remove(id)))).catch(() => {});
    await eraseNotes();
    // Other tabs let go of it when they hear of the deletion.
    await deleteDB(this.openDbOptions.name ?? DB_NAME);
  }

  /** The bytes of a file kept in this browser. */
  async fileBlob(file: FileRecord): Promise<Blob | undefined> {
    if (file.onDisk) return this.fileStore?.get(file.id);
    return file.blob ?? this.storage?.fileBlob(file.id);
  }

  /** Remove files on disk that no chat entry points at any more. */
  private async sweepDisk(): Promise<void> {
    const storage = this.storage;
    if (!storage || !this.fileStore) return;
    try {
      await sweepFiles(this.fileStore, (id) => storage.getFile(id), Date.now());
    } catch (error) {
      this.storageError("sweep", error);
    }
  }

  private sealing: Promise<unknown> = Promise.resolve();
  /** Files on disk from before they were sealed, one tab at a time. Returns how many are left. */
  private sealDisk(store: SealedFileStore): Promise<number> {
    const work = this.sealing.then(async (): Promise<number> => (navigator.locks ? await navigator.locks.request("lanchat-seal-files", () => store.sealOld()) : store.sealOld()));
    this.sealing = work.catch(() => {});
    return work;
  }

  async init(): Promise<void> {
    if (this.storage) return;
    if (!this.dbReady) {
      this.dbReady = (async () => {
        try {
        const db = await openLanChatDB({
          ...this.openDbOptions,
          onBlocked: () => {
            this.storageWarning = "Database upgrade blocked — close this app's other tabs and reload.";
            this.events.onStorageError?.("openDB", new Error("blocked"));
            this.emit();
          },
          onBlocking: () => {
            this.storageWarning = "A newer tab of this app needs this one closed to upgrade storage.";
            this.emit();
          },
          unlock: async (attempt) => {
            this.lockEnabled = true;
            await new Promise<void>((resolve) => {
              this.unlock = async (passphrase) => {
                const right = await attempt(passphrase);
                if (right) {
                  this.unlock = null;
                  resolve();
                }
                return right;
              };
              this.emit();
            });
            this.emit();
          },
          onTerminated: () => {
            this.storageWarning = "Local storage connection was lost — reload to continue.";
            this.emit();
          },
        });
        this.identity = await DeviceIdentity.open(db);
        this.db = db;
        this.lockEnabled = await hasLock(db);
        const vault = vaultFor(db);
        const sealed = this.fileStore && new SealedFileStore(this.fileStore, vault);
        this.fileStore = sealed;
        openNotesWith(vault);
        await sealNotes().catch((error) => this.storageError("notes", error));
        this.storage = new IdbChatStorage(db);
        if (this.storageWarning) {
          this.storageWarning = "";
          this.emit();
        }
        // Never waited for: Firefox asks the person, and answers only when they do. Rejoining after
        // a reload waits for this function. Best-effort; the storage caveat is documented in the UI.
        if (typeof navigator !== "undefined" && typeof localStorage !== "undefined") {
          void checkPersistence(navigator.storage, localStorage)
            .then((check) => {
              this.storagePersisted = check.persisted;
              this.storageNoticeDue = shouldShowNotice(check.record, check.persisted, Date.now());
              this.emit();
            })
            .catch(() => {});
        }
        // Disappearing messages that came due while the app was closed are
        // removed before anything is shown, even before joining a room.
        try {
          await this.storage.expire(Date.now());
        } catch (error) {
          this.storageError("expire", error);
        }
        // What is not worth keeping goes first, so it is not sealed for nothing.
        void this.sweepDisk()
          .then(async () => {
            const left = sealed ? await this.sealDisk(sealed) : 0;
            if (left) throw new Error(`${left} files not sealed`);
          })
          .catch((error) => this.storageError("seal", error));
        } catch (error) {
          this.dbReady = null;
          this.storageError("openDB", error);
          throw error;
        }
      })();
    }
    await this.dbReady;
  }

  private wireSignaling(): void {
    this.signaling.onState = (phase, detail) => {
      if (phase === "reconnecting" && this.phase === "online") note("server:lost");
      else if (phase === "online" && this.phase === "reconnecting") note("server:back");
      else if (phase === "dead" && this.phase !== "dead") note("server:gave-up");
      this.phase = phase;
      this.stateDetail = detail ?? "";
      this.emit();
    };
    this.signaling.onJoined = (msg) => {
      this.selfSig = msg.id;
      this.room = msg.room;
      this.rosterKeys = new Set();
      // After our own lost connection the others come back one by one; nobody is on the clock.
      for (const id of [...this.departures.keys()]) this.clearDeparture(id);
      this.peers = this.liftRoster(msg.peers);
      this.self = { id: this.keyOf.get(msg.id) ?? msg.id, nick: msg.nick };
      this.error = null;
      this.joinRequests = [];
      this.startRoom(msg.room);
      this.syncPairs(this.peers);
      this.emit();
    };
    this.signaling.onPeers = (msg) => {
      if (this.phase !== "online") return;
      this.peers = this.liftRoster(msg.peers);
      this.syncPairs(this.peers);
      this.emit();
    };
    this.signaling.onRelay = (msg) => {
      const id = this.keyOf.get(msg.from.id);
      if (id === undefined) return;
      const inRoster = this.self !== null && id !== this.self.id && !this.roomState.removed.includes(id) && this.peers.some((p) => p.id === id);
      let pair = this.pairs.get(id);
      const action = classifyRelay(pair, msg.kind, msg.payload, inRoster);
      if (action === "drop") return;
      if (action === "replace") {
        // The remote side started a fresh connection (after a failure on its
        // end, or ours): answer it with a fresh pair instead of the dead one.
        if (pair) this.dropPair(id, pair);
        pair = this.createPair(id, false);
      }
      if (msg.kind === "sdp") void pair?.handleDescription(msg.payload);
      else if (msg.kind === "ice") void pair?.handleCandidate(msg.payload);
    };
    this.signaling.onRoom = (msg) => {
      const previouslyRemoved = this.roomState.removed;
      this.ownerSig = msg.owner;
      this.roomState = {
        owner: this.keyOfSig(msg.owner),
        locked: msg.locked,
        passcode: msg.passcode,
        name: cleanText(msg.name, ROOM_NAME_MAX),
        visible: msg.visible === true,
        discovery: msg.discovery === true,
        maxFileBytes: validFileLimit(msg.maxFileBytes) ? msg.maxFileBytes : null,
        members: (Array.isArray(msg.members) ? msg.members : []).flatMap((m) => {
          const nick = cleanText(m?.nick, 32);
          return typeof m?.pid === "string" && nick ? [{ pid: m.pid, nick }] : [];
        }),
        removed: (Array.isArray(msg.removed) ? msg.removed : []).filter((pid) => typeof pid === "string"),
      };
      this.applyFileLimits();
      this.closeRemovedLinks();
      // The roster can arrive before the controls when an admin is readmitted.
      if (previouslyRemoved.some((id) => this.rosterKeys.has(id) && !this.roomState.removed.includes(id))) {
        this.syncPairs(this.peers);
      }
      this.announcements?.handleOwnerChange();
      this.emit();
    };
    this.signaling.onJoinRequest = (request) => {
      if (this.phase !== "online" || this.joinRequests.some((r) => r.id === request.id)) return;
      this.joinRequests = [...this.joinRequests, request];
      this.emit();
    };
    this.signaling.onJoinRequestResolved = (resolved) => {
      const request = this.joinRequests.find((r) => r.id === resolved.id);
      if (!request) return;
      this.joinRequests = this.joinRequests.filter((r) => r.id !== resolved.id);
      // Everyone in the room sees who decided; the person who answered already knows.
      if (resolved.by !== undefined && resolved.by !== this.profile.nick) {
        if (resolved.outcome === "approved") this.notice(`${resolved.by} let ${request.nick} in.`);
        else if (resolved.outcome === "denied") this.notice(`${resolved.by} turned ${request.nick} away.`);
      }
      this.emit();
    };
    this.signaling.onError = (code, message) => {
      note(`error:${code}`);
      if (code.startsWith("pin-")) {
        // Back to the join screen, which asks for the PIN. A tab already in the room is here
        // because the admin reset the name, so the screen is told which room it was.
        this.error = { code, message, room: this.room };
        void this.leave();
        return;
      }
      if (code === "removed" || code === "room-deleted") {
        // Removed, or the room itself was deleted: it is over for this browser.
        void this.leave().then(() => {
          this.error = { code, message };
          this.emit();
        });
        return;
      }
      if (code === "request-gone") {
        // Another member answered first; their answer already closed the prompt.
        return;
      }
      if (code === "not-owner" || code === "bad-request") {
        // A refused room-control request: tell the person, keep the session.
        this.notice(code === "not-owner" ? "Only the admin can change that." : "The room server refused that change.");
        return;
      }
      this.error = { code, message };
      this.emit();
    };
    this.signaling.onTaken = () => {
      note("seat:taken");
      // The server's wording predates history moves; the same profile may
      // now join from another device as well as another tab.
      const message = "You opened this room in another tab or on another device.";
      this.taken = message;
      // The other tab is the one in the room now. Close this tab's links, or the others would
      // keep talking to a tab that is no longer there.
      for (const [id, pair] of [...this.pairs]) this.dropPair(id, pair);
      this.channelStates = {};
      for (const id of [...this.stuckTimers.keys(), ...Object.keys(this.stuckLinks)]) this.clearStuck(id);
      this.phase = "dead";
      this.stateDetail = message;
      this.emit();
    };
  }

  private startRoom(room: string): void {
    if (this.messenger && this.messenger.room === room) return;
    this.messenger?.dispose();
    this.files?.dispose();
    if (!this.storage) return;
    this.messenger = new Messenger({
      identity: this.identity,
      storage: this.storage,
      profile: this.profile,
      room,
      transport: {
        isOpen: (peerId) => this.linkReady(peerId),
        send: (peerId, data) => this.sendOnChannel(peerId, data),
        isAway: (peerId) => this.departures.has(peerId),
      },
      events: {
        onChange: () => this.emit(),
        onPeerReady: (peer) => {
          this.groupManager?.handlePeerOpen(peer.profileId);
          this.statusManager?.requestFrom(peer.profileId);
          this.announcements?.handlePeerReady(peer.peerId);
          // The owner's identity may only now be known.
          this.announcements?.handleOwnerChange();
          this.emit();
        },
        onPeerGone: (peer) => {
          this.groupManager?.handlePeerClose(peer.profileId);
          this.groupFiles?.handlePeerClose(peer.profileId);
        },
        onStorageError: (op, error) => this.storageError(op, error),
        onNotice: (text) => this.notice(text),
        onExpired: () => {
          void this.sweepDisk();
          this.emit();
        },
      },
    });
    const limits = fileLimits(this.phone, this.fileStore !== undefined);
    this.files = new FileTransferManager({
      store: this.fileStore,
      maxSendBytes: limits.send,
      maxReceiveBytes: limits.receive,
      storage: this.storage,
      profile: this.profile,
      room,
      transport: {
        isOpen: (peerId) => this.linkReady(peerId),
        send: (peerId, data) => this.sendOnChannel(peerId, data),
        bufferedAmount: (peerId) => this.pairs.get(peerId)?.dataChannel?.bufferedAmount ?? 0,
        waitForDrain: (peerId, highWater) => this.waitForDrain(peerId, highWater),
        maxMessageSize: (peerId) => this.pairs.get(peerId)?.maxMessageSize ?? 0,
      },
      peerForConversation: (conversationId) => this.messenger?.peerIdForConversation(conversationId),
      peerProfileId: (peerId) => this.messenger?.getPeer(peerId)?.profileId,
      ttlFor: (conversationId) => this.messenger?.timerFor(conversationId),
      events: {
        onChange: () => this.emit(),
        onExpiry: (at) => this.messenger?.scheduleSweep(at),
        onOffer: (file, peerId) => {
          this.offers = [file, ...this.offers.filter((f) => f.id !== file.id)];
          // The sender may have started with a file instead of a text: make
          // sure the receiver gets a conversation for the incoming record.
          const peer = this.messenger?.getPeer(peerId);
          if (peer) {
            void this.messenger
              ?.openDirect(peer.profileId, peer.nick, peer.avatar)
              .then(() => this.emit());
          }
          this.emit();
        },
        onBatch: (_batch, peerId) => {
          const peer = this.messenger?.getPeer(peerId);
          if (peer) void this.messenger?.openDirect(peer.profileId, peer.nick, peer.avatar).then(() => this.emit());
        },
        onComplete: () => this.emit(),
        onStorageError: (op, error) => this.storageError(op, error),
        onNotice: (text) => this.notice(text),
      },
    });
    this.groupManager = new GroupManager({
      identity: this.identity,
      storage: this.storage,
      profile: this.profile,
      room,
      now: () => this.signaling.serverNow(),
      transport: {
        isOpen: (peerId) => this.linkReady(peerId),
        send: (peerId, data) => this.sendOnChannel(peerId, data),
        peerIdForProfile: (profileId) => this.peerIdForProfile(profileId),
        peerProfileId: (peerId) => this.messenger?.getPeer(peerId)?.profileId,
        peerInfo: (profileId) => {
          const peerId = this.peerIdForProfile(profileId);
          const peer = peerId ? this.messenger?.getPeer(peerId) : undefined;
          return peer ? { nick: peer.nick, avatar: peer.avatar } : undefined;
        },
      },
      events: {
        onChange: () => this.emit(),
        onMessage: () => this.emit(),
        onTyping: () => this.emit(),
        onStorageError: (op, error) => this.storageError(op, error),
        onNotice: (text) => this.notice(text),
      },
    });
    this.groupFiles = new GroupFileManager({
      storage: this.storage,
      profile: this.profile,
      room,
      transport: {
        isOpen: (peerId) => this.linkReady(peerId),
        send: (peerId, data) => this.sendOnChannel(peerId, data),
        bufferedAmount: (peerId) => this.pairs.get(peerId)?.dataChannel?.bufferedAmount ?? 0,
        waitForDrain: (peerId, highWater) => this.waitForDrain(peerId, highWater),
        maxMessageSize: (peerId) => this.pairs.get(peerId)?.maxMessageSize ?? 0,
        peerIdForProfile: (profileId) => this.peerIdForProfile(profileId),
        peerProfileId: (peerId) => this.messenger?.getPeer(peerId)?.profileId,
      },
      getGroup: (groupId) => this.groupManager?.getGroup(groupId),
      events: {
        onChange: () => this.emit(),
        onOffer: (file) => {
          this.offers = [file, ...this.offers.filter((f) => f.id !== file.id)];
          this.emit();
        },
        onComplete: () => this.emit(),
        onStorageError: (op, error) => this.storageError(op, error),
        onNotice: (text) => this.notice(text),
      },
    });
    this.statusManager = new StatusManager({
      storage: this.storage,
      profile: this.profile,
      room,
      transport: {
        isOpen: (peerId) => this.linkReady(peerId),
        send: (peerId, data) => this.sendOnChannel(peerId, data),
        bufferedAmount: (peerId) => this.pairs.get(peerId)?.dataChannel?.bufferedAmount ?? 0,
        waitForDrain: (peerId, highWater) => this.waitForDrain(peerId, highWater),
        maxMessageSize: (peerId) => this.pairs.get(peerId)?.maxMessageSize ?? 0,
        peerIdForProfile: (profileId) => this.peerIdForProfile(profileId),
        peerProfileId: (peerId) => this.messenger?.getPeer(peerId)?.profileId,
        peerInfo: (profileId) => {
          const peerId = this.peerIdForProfile(profileId);
          const peer = peerId ? this.messenger?.getPeer(peerId) : undefined;
          return peer ? { nick: peer.nick, avatar: peer.avatar } : undefined;
        },
      },
      peers: () => {
        const ids: string[] = [];
        for (const peer of this.peers) {
          if (peer.id === this.self?.id) continue;
          const profileId = this.messenger?.getPeer(peer.id)?.profileId;
          if (profileId) ids.push(profileId);
        }
        return ids;
      },
      now: () => this.signaling.serverNow(),
      events: {
        onChange: () => this.emit(),
        onStatus: () => this.emit(),
        onExpired: () => this.emit(),
        onStorageError: (op, error) => this.storageError(op, error),
        onNotice: (text) => this.notice(text),
      },
    });
    this.announcements = new RoomAnnouncements({
      room,
      profileId: this.profile.id,
      transport: {
        isOpen: (peerId) => this.linkReady(peerId),
        send: (peerId, data) => this.sendOnChannel(peerId, data),
        peers: () => this.peers.filter((p) => p.id !== this.self?.id).map((p) => p.id),
        peerProfileId: (peerId) => this.messenger?.getPeer(peerId)?.profileId,
      },
      ownerProfileId: () => this.ownerProfileId(),
      onChange: () => this.emit(),
    });
    this.controls = new DataControls(
      this.storage,
      this.messenger,
      this.files,
      this.groupManager,
      this.groupFiles,
      () => this.sweepDisk(),
    );
    this.roomReady = Promise.all([
      this.messenger.init(),
      this.groupManager.init(),
      this.statusManager.init(),
    ]).then(() => undefined).catch((error) => {
      this.storageError("init", error);
    });
  }

  /** True when this session owns the room. */
  get isOwner(): boolean {
    return this.self !== null && this.roomState.owner === this.self.id;
  }

  /** Profile id of the room owner, once their identity handshake is in. */
  ownerProfileId(): string | undefined {
    const owner = this.roomState.owner;
    if (owner === null) return undefined;
    if (owner === this.self?.id) return this.profile.id;
    return this.messenger?.getPeer(owner)?.profileId;
  }

  setRoomLocked(locked: boolean): void {
    if (this.isOwner) this.signaling.setRoomLocked(locked);
  }

  setRoomPasscode(passcode: string | null): void {
    if (this.isOwner) this.signaling.setRoomPasscode(passcode);
  }

  /** Owner only. Null or blank goes back to the default name; an invalid name is not sent. */
  setRoomName(name: string | null): void {
    if (!this.isOwner) return;
    const trimmed = name === null ? "" : name.trim();
    if (trimmed.length === 0) this.signaling.setRoomName(null);
    else if (validRoomName(trimmed)) this.signaling.setRoomName(trimmed);
  }

  /** Any member: let in a person who asked to join, or turn them away. The first answer wins. */
  decideJoinRequest(id: string, approve: boolean): void {
    if (this.phase === "online" && this.joinRequests.some((r) => r.id === id)) this.signaling.decideRequest(id, approve);
  }

  /** Owner only. Needs a server that offers the list. */
  setRoomVisible(visible: boolean): void {
    if (this.isOwner && this.roomState.discovery) this.signaling.setRoomVisible(visible);
  }

  deleteRoom(): void {
    if (this.isOwner) this.signaling.deleteRoom();
  }

  removeFromRoom(peerId: string): void {
    const sig = this.sigOf.get(peerId);
    if (this.isOwner && sig !== undefined && peerId !== this.self?.id) this.signaling.removeFromRoom(sig);
  }

  postAnnouncement(text: string): boolean {
    return this.announcements?.post(text) ?? false;
  }

  clearAnnouncement(): boolean {
    return this.announcements?.clear() ?? false;
  }

  async loadStickers(): Promise<void> {
    await this.init();
    if (!this.storage) return;
    try {
      this.stickers = await this.storage.listStickers();
    } catch (error) {
      this.storageError("listStickers", error);
    }
    this.emit();
  }

  /** Make a custom sticker from a photo and keep it in this browser. */
  async addSticker(file: Blob): Promise<CustomSticker> {
    await this.init();
    if (!this.storage) throw new Error("Local storage is unavailable.");
    if (this.stickers.length >= MAX_CUSTOM_STICKERS) {
      throw new Error(`You can keep ${MAX_CUSTOM_STICKERS} stickers. Delete one first.`);
    }
    const data = await makeStickerData(file);
    const existing = this.stickers.find((s) => s.data === data);
    if (existing) return existing;
    const sticker: CustomSticker = { id: randomId(), data, createdAt: Date.now() };
    try {
      await this.storage.putSticker(sticker);
    } catch (error) {
      this.storageError("putSticker", error);
      throw new Error("Could not save the sticker.");
    }
    this.stickers = [...this.stickers, sticker];
    this.emit();
    return sticker;
  }

  async deleteSticker(id: string): Promise<void> {
    if (!this.storage) return;
    try {
      await this.storage.deleteSticker(id);
    } catch (error) {
      this.storageError("deleteSticker", error);
      return;
    }
    this.stickers = this.stickers.filter((s) => s.id !== id);
    this.emit();
  }

  /** Set a direct chat's disappearing-message timer (0 = off). */
  async setDisappearing(conversationId: string, after: number): Promise<void> {
    if (conversationId.startsWith("grp:")) throw new Error("disappearing messages are for direct chats");
    await this.messenger?.setTimer(conversationId, after);
  }

  /** Send a sticker to a direct chat or a group. */
  async sendSticker(conversationId: string, sticker: Sticker): Promise<void> {
    if (conversationId.startsWith("grp:")) await this.groupManager?.sendSticker(conversationId, sticker);
    else await this.messenger?.sendSticker(conversationId, sticker);
  }

  peerIdForProfile(profileId: string): string | undefined {
    for (const peer of this.peers) {
      if (this.messenger?.getPeer(peer.id)?.profileId === profileId) return peer.id;
    }
    return undefined;
  }

  private linkReady(peerId: string): boolean {
    const pair = this.pairs.get(peerId);
    return pair?.channelState === "open" && (!this.identity || this.authenticated.has(pair));
  }

  private sendOnChannel(peerId: string, data: string | ArrayBuffer): boolean {
    const pair = this.pairs.get(peerId);
    if (!pair || (this.identity && !this.authenticated.has(pair))) return false;
    const channel = pair.dataChannel;
    if (!channel || channel.readyState !== "open") return false;
    try {
      if (typeof data === "string") channel.send(data);
      else channel.send(data);
      return true;
    } catch {
      return false;
    }
  }

  private waitForDrain(peerId: string, highWater = TRANSFER_HIGH_WATER): Promise<void> {
    const channel = this.pairs.get(peerId)?.dataChannel;
    if (!channel || channel.readyState !== "open") return Promise.resolve();
    if (channel.bufferedAmount <= highWater / 2) return Promise.resolve();
    channel.bufferedAmountLowThreshold = Math.max(16 * 1024, Math.min(highWater / 2, 256 * 1024));
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        channel.removeEventListener("bufferedamountlow", finish);
        channel.removeEventListener("close", finish);
        resolve();
      };
      const timer = setTimeout(finish, 5_000);
      channel.addEventListener("bufferedamountlow", finish, { once: true });
      channel.addEventListener("close", finish, { once: true });
    });
  }

  /** Turn the server's list into one filed by profile id, and remember how to address each person. */
  private liftRoster(roster: PeerInfo[]): PeerInfo[] {
    this.sigOf = new Map();
    this.keyOf = new Map();
    const lifted = roster.map((p) => {
      const key = p.pid ?? p.id;
      this.sigOf.set(key, p.id);
      this.keyOf.set(p.id, key);
      return { ...p, id: key };
    });
    if (this.roomState.owner !== null || this.ownerSig !== null) {
      this.roomState = { ...this.roomState, owner: this.keyOfSig(this.ownerSig) };
    }
    return lifted;
  }

  private keyOfSig(sig: string | null): string | null {
    return sig === null ? null : (this.keyOf.get(sig) ?? sig);
  }

  /** The owner took someone out: close our links to them, wherever the server's list stands. */
  private closeRemovedLinks(): void {
    for (const pid of this.roomState.removed) {
      this.clearRestart(pid);
      this.clearStuck(pid);
      delete this.channelStates[pid];
      const pair = this.pairs.get(pid);
      if (!pair) continue;
      this.dropPair(pid, pair);
    }
  }

  private syncPairs(roster: PeerInfo[]): void {
    if (!this.self) return;
    const removed = new Set(this.roomState.removed);
    for (const [id, pair] of [...this.pairs]) {
      if (roster.some((p) => p.id === id)) {
        if (this.departures.has(id)) {
          this.clearDeparture(id);
          // Same link as before: nothing greets them again, so send what waited now.
          const profileId = this.messenger?.getPeer(id)?.profileId;
          if (profileId && this.self) this.messenger?.flushQueue(conversationIdFor(this.self.id, profileId));
        }
        continue;
      }
      // A working link to someone the server does not list yet is kept: after a lost server
      // connection the others come back one by one. One the server listed a moment ago and now
      // does not may only have lost the server (a phone does, whenever it is in the background),
      // so the link gets a while; leaving closes it from their side.
      if (pair.channelState === "open" && !removed.has(id)) {
        if (this.rosterKeys.has(id)) this.awaitReturn(id, pair);
        continue;
      }
      this.dropPair(id, pair);
      delete this.channelStates[id];
    }
    this.rosterKeys = new Set(roster.map((p) => p.id));
    for (const id of [...this.restartTimers.keys()]) {
      if (!roster.some((p) => p.id === id)) this.clearRestart(id);
    }
    for (const id of [...this.stuckTimers.keys(), ...Object.keys(this.stuckLinks)]) {
      if (!roster.some((p) => p.id === id)) this.clearStuck(id);
    }
    for (const peer of roster) {
      if (peer.id === this.self.id || removed.has(peer.id) || this.pairs.has(peer.id)) continue;
      // The higher id offers; the lower id answers (see politeSide).
      this.createPair(peer.id, this.self.id > peer.id);
    }
  }

  private awaitReturn(peerId: string, pair: PeerPair): void {
    this.clearDeparture(peerId);
    this.departures.set(
      peerId,
      setTimeout(() => {
        this.departures.delete(peerId);
        if (this.pairs.get(peerId) !== pair || this.peers.some((p) => p.id === peerId)) return;
        note("link:gave-up");
        this.dropPair(peerId, pair);
        delete this.channelStates[peerId];
        this.emit();
      }, DEPARTED_GRACE_MS),
    );
  }

  private clearDeparture(peerId: string): void {
    const timer = this.departures.get(peerId);
    if (timer !== undefined) clearTimeout(timer);
    this.departures.delete(peerId);
  }

  /**
   * A file can be chosen just as the links are being made again: a phone is in the background
   * while its file picker is open. Wait a little for them before saying nobody is there.
   */
  private async linksBack(conversationId: string): Promise<void> {
    const until = Date.now() + SEND_WAIT_MS;
    while (this.self && !this.linkedFor(conversationId) && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  private linkedFor(conversationId: string): boolean {
    if (!conversationId.startsWith("grp:")) return this.messenger?.isPeerOnline(conversationId) ?? false;
    const others = (this.groupManager?.getGroup(conversationId)?.members ?? []).filter((m) => !m.left && m.profileId !== this.self?.id);
    // Somebody linked, and nobody who is in the room still without a link.
    return (
      others.some((m) => this.isProfileOnline(m.profileId)) &&
      others.every((m) => this.isProfileOnline(m.profileId) || !this.peers.some((p) => p.id === m.profileId))
    );
  }

  /** On wake or manual retry, leave new negotiations and working transfers alone. */
  resumeConnections(): void {
    this.signaling.nudge();
    if (!this.self || this.phase !== "online") return;
    let changed = false;
    for (const id of Object.keys(this.stuckLinks)) {
      if (id === this.self.id || this.roomState.removed.includes(id) || !this.rosterKeys.has(id)) continue;
      const pair = this.pairs.get(id);
      if (pair?.channelState === "open" || this.channelStates[id] === "unstable") continue;
      this.clearStuck(id);
      this.clearRestart(id);
      if (pair) this.dropPair(id, pair);
      this.createPair(id, true);
      changed = true;
    }
    if (changed) this.emit();
  }

  async forgetDevice(id: string): Promise<void> {
    await this.identity?.forget(id);
    this.emit();
  }

  async confirmDevice(id: string, code: string): Promise<void> {
    const changed = await this.identity?.confirm(id, code);
    if (!changed) {
      this.emit();
      return;
    }
    this.identityProblems.delete(id);
    const pair = this.pairs.get(id);
    if (pair) this.dropPair(id, pair);
    if (this.self && this.rosterKeys.has(id)) this.createPair(id, true);
    this.emit();
  }

  /** Build, wire and register a pair for one room peer. */
  private createPair(peerId: string, offer: boolean): PeerPair {
    if (!this.self) throw new Error("not in a room");
    this.clearRestartTimer(peerId);
    const identity = this.identity;
    const me = this.profile.id;
    const room = this.room;
    let sent: Promise<void> | undefined;
    let checking: Promise<void> | undefined;
    const failed = (err: unknown) => {
      if (this.pairs.get(peerId) !== pair) return;
      const problem = err instanceof Error && err.message === "Device key changed"
        ? "Device key changed. Verify the change with this person before trusting a new key."
        : "Could not verify this connection. Both people should reload the latest app.";
      this.identityProblems.set(peerId, problem);
      this.notice(problem);
      this.emit();
    };
    const introduce = async () => {
      if (!identity) return;
      await pair.whenBindable();
      if (this.pairs.get(peerId) !== pair) return;
      const proof = await identity.introduction(room, me, peerId, pair.identityBinding(true));
      if (this.pairs.get(peerId) === pair && pair.dataChannel?.readyState === "open")
        pair.dataChannel.send(proof);
    };
    const pair: PeerPair = new PeerPair(
      {
        relay: (to, kind, payload) => {
          const sig = this.sigOf.get(to);
          if (sig !== undefined) this.signaling.relay(sig, kind, payload);
        },
      },
      peerId,
      this.self.id,
      {
        onChannelState: (id, state) => {
          // A superseded pair can still report its own teardown; ignore it.
          if (this.pairs.get(id) !== pair) return;
          if (state !== "connecting" && this.channelStates[id] !== state) note(`link:${state}`);
          this.channelStates = { ...this.channelStates, [id]: state };
          this.log = [`channel ${state} → ${id}`, ...this.log].slice(0, 12);
          if (state === "closed" || state === "failed") {
            this.messenger?.handlePeerClose(id);
            this.files?.handlePeerClose(id);
            this.moveSender?.handlePeerClose(id);
            this.moveReceiver?.handlePeerClose(id);
          }
          if (state === "failed") this.scheduleRestart(id, pair);
          // Closed from their side while they are still in the room (they dropped us when the
          // server lost sight of this device): make a new one.
          if (state === "closed" && this.peers.some((p) => p.id === id)) {
            this.scheduleRestart(id, pair);
            pair.dispose();
          }
          if ((state === "closed" || state === "failed") && !this.peers.some((p) => p.id === id)) {
            // Kept while the server did not list them; now the link itself is gone.
            this.dropPair(id, pair);
            delete this.channelStates[id];
          }
          this.emit();
        },
        onOpen: (id, channel) => {
          if (this.pairs.get(id) !== pair) return;
          this.clearOpening(pair);
          this.restartAttempts.delete(id);
          this.clearStuck(id);
          channel.bufferedAmountLowThreshold = 256 * 1024;
          if (identity) {
            sent ??= introduce();
            void sent.catch(failed);
          } else {
            this.messenger?.announce(id);
            this.moveReceiver?.handlePeerOpen(id);
          }
        },
        onData: async (id, data) => {
          if (this.pairs.get(id) !== pair) return;
          if (identity && !this.authenticated.has(pair)) {
            if (!checking) {
              checking = (async () => {
                if (typeof data !== "string") throw new Error("Missing device proof");
                sent ??= introduce();
                await sent;
                await identity.authenticate(data, room, id, me, pair.identityBinding(false));
                if (this.pairs.get(id) !== pair || pair.dataChannel?.readyState !== "open") return;
                this.authenticated.add(pair);
                this.identityProblems.delete(id);
                this.emit();
                this.messenger?.announce(id);
                this.moveReceiver?.handlePeerOpen(id);
              })().catch(failed);
              return;
            }
            await checking;
            if (!this.authenticated.has(pair) || this.pairs.get(id) !== pair) return;
          }
          // History-move frames are for this device's move only; nobody else
          // needs to see them.
          if (typeof data === "string" && isMoveFrame(data)) {
            const frame = parseMoveFrame(data);
            if (frame) {
              this.moveSender?.receive(id, frame);
              this.moveReceiver?.receive(id, frame);
            }
            return;
          }
          const messenger = this.messenger;
          const files = this.files;
          const groups = this.groupManager;
          const groupFiles = this.groupFiles;
          const statuses = this.statusManager;
          // Preserve frame order while the room's history loads.
          void this.roomReady.then(() => {
            if (this.messenger !== messenger || this.files !== files) return;
            // Every manager filters by frame kind / transfer id, so each one
            // sees every frame and keeps only its own.
            if (typeof data === "string") {
              messenger?.receive(id, data);
              groups?.receive(id, data);
            }
            files?.receive(id, data);
            groupFiles?.receive(id, data);
            statuses?.receive(id, data);
            this.announcements?.receive(id, data);
          });
        },
        onLog: (line) => {
          this.log = [line, ...this.log].slice(0, 12);
          this.emit();
        },
      },
      this.pcFactory,
    );
    this.pairs.set(peerId, pair);
    this.channelStates = { ...this.channelStates, [peerId]: "connecting" };
    if (offer) pair.offer();
    this.watchOpening(peerId, pair, offer);
    this.watchStuck(peerId);
    return pair;
  }

  /** Counts from the first attempt: rebuilding the pair does not start the wait again. */
  private watchStuck(peerId: string): void {
    if (this.stuckTimers.has(peerId) || this.stuckLinks[peerId]) return;
    this.stuckTimers.set(
      peerId,
      setTimeout(() => {
        this.stuckTimers.delete(peerId);
        const state = this.channelStates[peerId];
        if (state === "open" || state === "unstable" || !this.peers.some((p) => p.id === peerId)) return;
        // While the server is away the banner says so; look again when it is back.
        if (this.phase !== "online") return this.watchStuck(peerId);
        note("link:stuck");
        this.stuckLinks = { ...this.stuckLinks, [peerId]: true };
        this.emit();
      }, LINK_STUCK_MS),
    );
  }

  private clearStuck(peerId: string): void {
    const timer = this.stuckTimers.get(peerId);
    if (timer) clearTimeout(timer);
    this.stuckTimers.delete(peerId);
    if (!this.stuckLinks[peerId]) return;
    const { [peerId]: _gone, ...rest } = this.stuckLinks;
    this.stuckLinks = rest;
  }

  /**
   * A link can stay half made (an offer or answer that never arrived) without ever turning
   * "failed". Give the original offerer a head start, but let the other side take over
   * if no fresh offer arrives.
   */
  private watchOpening(peerId: string, pair: PeerPair, offered: boolean): void {
    const attempt = this.restartAttempts.get(peerId) ?? 0;
    const delay = Math.min(LINK_OPEN_TIMEOUT_CAP_MS, LINK_OPEN_TIMEOUT_MS * (attempt + 1));
    const timer = setTimeout(
      () => {
        this.openingTimers.delete(pair);
        if (this.pairs.get(peerId) !== pair || pair.disposed || pair.channelState === "open") return;
        // Without the server there is no way to offer again; look again later.
        if (this.phase !== "online" || !this.peers.some((p) => p.id === peerId)) return this.watchOpening(peerId, pair, offered);
        note("link:not-opened");
        this.log = [`link to ${peerId} did not open; starting it again`, ...this.log].slice(0, 12);
        pair.dispose();
        this.scheduleRestart(peerId, pair);
      },
      delay + (offered ? 0 : LINK_OPEN_TIMEOUT_MS / 2),
    );
    this.openingTimers.set(pair, timer);
  }

  private clearOpening(pair: PeerPair): void {
    clearTimeout(this.openingTimers.get(pair));
    this.openingTimers.delete(pair);
  }

  /** Tear down one pair and fail anything in flight on it. */
  private dropPair(peerId: string, pair: PeerPair): void {
    this.clearOpening(pair);
    if (this.pairs.get(peerId) === pair) {
      this.pairs.delete(peerId);
      this.clearDeparture(peerId);
    }
    pair.dispose();
    this.messenger?.handlePeerClose(peerId);
    this.files?.handlePeerClose(peerId);
    this.moveSender?.handlePeerClose(peerId);
    this.moveReceiver?.handlePeerClose(peerId);
  }

  /**
   * A failed pair is never reused: forget it, then rebuild it after a backoff
   * while the peer is still in the room. Either side may be the only one that
   * noticed the failure, so the rebuilt pair always offers: the remote sees a
   * new pair instance and replaces its own (classifyRelay), and a collision
   * between two fresh pairs is settled by the usual polite/impolite rule.
   */
  private scheduleRestart(peerId: string, failed: PeerPair): void {
    this.clearOpening(failed);
    if (this.pairs.get(peerId) === failed) this.pairs.delete(peerId);
    this.clearRestartTimer(peerId);
    const attempt = this.restartAttempts.get(peerId) ?? 0;
    this.restartAttempts.set(peerId, attempt + 1);
    const timer = setTimeout(() => {
      this.restartTimers.delete(peerId);
      if (!this.self || this.phase !== "online" || this.pairs.has(peerId)) return;
      if (!this.peers.some((p) => p.id === peerId)) return;
      this.createPair(peerId, true);
      this.emit();
    }, pairRestartDelay(attempt));
    this.restartTimers.set(peerId, timer);
  }

  private clearRestartTimer(peerId: string): void {
    const timer = this.restartTimers.get(peerId);
    if (timer) clearTimeout(timer);
    this.restartTimers.delete(peerId);
  }

  private clearRestart(peerId: string): void {
    this.clearRestartTimer(peerId);
    this.restartAttempts.delete(peerId);
  }

  /**
   * `admit` is the one-time token from an approved join request; it takes the
   * place of the passcode for this first join.
   */
  async join(
    url: string,
    roomCode: string,
    nick: string,
    passcode?: string,
    admit?: string,
    resumed = false,
    pins?: PinEntry,
  ): Promise<void> {
    await this.init();
    this.resumedRoom = resumed ? roomCode : "";
    this.error = null;
    this.taken = "";
    this.log = [];
    this.serverUrl = url;
    this.profile = updateProfile(this.profile, { nick });
    saveProfile(this.profile);
    this.room = roomCode;
    this.startRoom(roomCode);
    if (this.messenger) {
      this.messenger.room = roomCode;
      this.messenger.profile = this.profile;
    }
    if (this.files) {
      this.files.room = roomCode;
      this.files.profile = this.profile;
    }
    if (this.groupManager) {
      this.groupManager.room = roomCode;
      this.groupManager.profile = this.profile;
    }
    if (this.groupFiles) {
      this.groupFiles.room = roomCode;
      this.groupFiles.profile = this.profile;
    }
    if (this.statusManager) {
      this.statusManager.room = roomCode;
      this.statusManager.profile = this.profile;
    }
    if (this.announcements) this.announcements.room = roomCode;
    await this.roomReady;
    const code = passcode?.trim();
    const adminToken = loadAdminToken(apiBase(url) ?? "");
    const identity = this.identity;
    this.signaling.prove = identity && ((text) => identity.prove(text));
    this.signaling.connect(url, roomCode, this.profile.nick, this.profile.id, code ? code : undefined, admit, didCreate(roomCode), adminToken || undefined, pins);
    this.emit();
  }

  /** Proof for asking to join a listed room, made with the same device key as a join. */
  async prove(text: string) {
    await this.init();
    return this.identity?.prove(text);
  }

  changePin(pin: string, newPin: string): Promise<PinChangeResult> {
    return this.signaling.changePin(pin, newPin);
  }

  async leave(): Promise<void> {
    this.signaling.stop();
    for (const pair of this.pairs.values()) {
      this.clearOpening(pair);
      pair.dispose();
    }
    this.pairs.clear();
    this.identityProblems.clear();
    for (const id of [...this.departures.keys()]) this.clearDeparture(id);
    for (const id of [...this.restartTimers.keys()]) this.clearRestart(id);
    this.restartAttempts.clear();
    this.messenger?.dispose();
    this.files?.dispose();
    this.groupManager?.dispose();
    this.groupFiles?.dispose();
    this.statusManager?.dispose();
    this.messenger = null;
    this.files = null;
    this.groupManager = null;
    this.groupFiles = null;
    this.statusManager = null;
    this.controls = null;
    this.announcements = null;
    this.roomState = NO_CONTROLS;
    this.applyFileLimits();
    this.joinRequests = [];
    this.peers = [];
    this.channelStates = {};
    for (const id of [...this.stuckTimers.keys(), ...Object.keys(this.stuckLinks)]) this.clearStuck(id);
    this.sigOf = new Map();
    this.keyOf = new Map();
    this.ownerSig = null;
    this.selfSig = "";
    this.rosterKeys = new Set();
    this.self = null;
    this.room = "";
    this.phase = "idle";
    this.stateDetail = "";
    this.emit();
  }

  async openDirectWithPeer(peerId: string): Promise<Conversation | undefined> {
    const peer = this.messenger?.getPeer(peerId);
    if (!peer || !this.messenger) return undefined;
    return this.messenger.openDirect(peer.profileId, peer.nick, peer.avatar);
  }

  async acceptOffer(transferId: string): Promise<void> {
    if (this.groupFiles?.record(transferId)) await this.groupFiles.accept(transferId);
    else await this.files?.accept(transferId);
    this.offers = this.offers.filter((f) => f.id !== transferId);
    this.emit();
  }

  async declineOffer(transferId: string): Promise<void> {
    if (this.groupFiles?.record(transferId)) await this.groupFiles.decline(transferId, "declined");
    else await this.files?.decline(transferId, "declined");
    this.offers = this.offers.filter((f) => f.id !== transferId);
    this.emit();
  }

  async updateProfile(patch: { nick?: string; avatar?: string }): Promise<void> {
    this.profile = updateProfile(this.profile, patch);
    saveProfile(this.profile);
    if (this.messenger) this.messenger.profile = this.profile;
    if (this.files) this.files.profile = this.profile;
    if (this.groupManager) this.groupManager.profile = this.profile;
    if (this.groupFiles) this.groupFiles.profile = this.profile;
    if (this.statusManager) this.statusManager.profile = this.profile;
    // Refresh peers' view of our name/avatar.
    if (this.messenger) {
      for (const peer of this.peers) {
        if (this.pairs.get(peer.id)?.channelState === "open") this.messenger.announce(peer.id);
      }
    }
    this.emit();
  }

  /** Largest file this device may send to a person. */
  get maxSendBytes(): number {
    return this.limits().send;
  }

  private limits(): FileLimits {
    return fileLimits(this.phone, this.fileStore !== undefined, this.roomState.maxFileBytes ?? undefined);
  }

  /** Both file managers follow the room's current limit. */
  private applyFileLimits(): void {
    const limits = this.limits();
    this.files?.setLimits(limits.send, limits.receive);
    this.groupFiles?.setMaxBytes(this.roomState.maxFileBytes ?? Number.MAX_SAFE_INTEGER);
  }

  /** Several files to one person with one question for them. */
  async sendFiles(conversationId: string, files: { source: FileSource; blob?: Blob }[]): Promise<FileRecord[]> {
    const peerId = this.messenger?.peerIdForConversation(conversationId);
    if (!peerId || !this.files) throw new Error("peer is offline");
    return this.files.sendBatch(conversationId, peerId, files);
  }

  answerBatch(batchId: string, accept: boolean): void {
    if (accept) this.files?.acceptBatch(batchId);
    else this.files?.declineBatch(batchId);
    this.emit();
  }

  async sendFile(conversationId: string, source: FileSource, blob?: Blob): Promise<FileRecord | undefined> {
    await this.linksBack(conversationId);
    if (conversationId.startsWith("grp:")) {
      if (!this.groupFiles) throw new Error("storage not ready");
      return this.groupFiles.sendFile(conversationId, source, blob);
    }
    const peerId = this.messenger?.peerIdForConversation(conversationId);
    if (!peerId || !this.files) throw new Error("peer is offline");
    return this.files.sendFile(conversationId, peerId, source, blob);
  }

  /** Delete one file from this browser: its chat entry and its bytes. */
  async removeFile(file: FileRecord): Promise<void> {
    // Anything still moving or waiting is ended first, so nothing writes it back.
    if (["offering", "waiting", "sending", "receiving"].includes(file.state)) await this.cancelTransfer(file.id);
    this.offers = this.offers.filter((f) => f.id !== file.id);
    try {
      await this.storage?.deleteFile(file.id);
      await this.fileStore?.remove(file.id);
    } catch (error) {
      this.storageError("deleteFile", error);
    }
    this.emit();
  }

  async cancelTransfer(transferId: string): Promise<void> {
    if (this.groupFiles?.record(transferId)) await this.groupFiles.cancel(transferId);
    else await this.files?.cancel(transferId);
    this.emit();
  }

  async retryTransfer(transferId: string): Promise<FileRecord | undefined> {
    const result = this.groupFiles?.record(transferId)
      ? await this.groupFiles.retry(transferId)
      : await this.files?.retry(transferId);
    this.emit();
    return result;
  }

  isProfileOnline(profileId: string): boolean {
    const peerId = this.peerIdForProfile(profileId);
    return peerId !== undefined && this.linkReady(peerId);
  }

  /** For the problem report: how the links and messages stand, as numbers and states only. */
  async diagnosticsSnapshot(): Promise<SessionSnapshot> {
    const links = await Promise.all([...this.pairs.values()].map(async (pair) => ({ state: pair.channelState, ...(await pair.path()) })));
    const chats = this.messenger?.listConversations() ?? [];
    const groups = this.groupManager?.listGroups() ?? [];
    const outgoing = chats.flatMap((c) => this.messenger?.getMessages(c.id) ?? []).filter((m) => m.direction === "out");
    const files: Record<string, number> = {};
    for (const id of [...chats.map((c) => c.id), ...groups.map((g) => g.id)]) {
      for (const file of await this.listFiles(id).catch(() => [])) files[file.state] = (files[file.state] ?? 0) + 1;
    }
    return {
      server: this.phase,
      people: this.peers.filter((p) => p.id !== this.self?.id).length,
      links,
      groupSizes: groups.map((g) => g.members.filter((m) => !m.left).length),
      directChats: chats.filter((c) => !c.id.startsWith("grp:")).length,
      messages: {
        waiting: outgoing.filter((m) => m.state === "queued").length,
        notDelivered: outgoing.filter((m) => m.state === "failed").length,
      },
      files,
    };
  }

  async listFiles(conversationId: string): Promise<FileRecord[]> {
    const stored = (await this.storage?.listFiles(conversationId)) ?? [];
    // Progress is persisted only every few chunks: prefer the live record of
    // an active transfer so the progress bar stays current.
    return stored.map((record) => {
      const live = this.files?.record(record.id) ?? this.groupFiles?.record(record.id);
      return live ? { ...live } : record;
    });
  }

  /**
   * The export file: messages and file details, plus (since 0.5) the
   * profile and, for a full export, the custom stickers, so the file can
   * move history to another browser.
   */
  /** The person closed the storage notice; it comes back only after two weeks. */
  dismissStorageNotice(): void {
    this.storageNoticeDue = false;
    if (typeof localStorage !== "undefined") dismissNotice(localStorage, Date.now());
    this.emit();
  }

  async exportJSON(scope: { type: "all" } | { type: "chat"; conversationId: string }): Promise<string> {
    if (!this.controls || !this.storage) throw new Error("storage not ready");
    const bundle: HistoryBundle = {
      ...(await this.controls.exportData(scope)),
      profile: { id: this.profile.id, nick: this.profile.nick, avatar: this.profile.avatar },
      ...(scope.type === "all" ? { stickers: await this.storage.listStickers() } : {}),
    };
    return `${JSON.stringify(bundle, null, 2)}\n`;
  }

  /**
   * Merge a history (export file or moved from another device) into this
   * browser. A browser with no chats of its own takes over the moved
   * profile. The page should reload afterwards so every chat reloads.
   */
  async importHistory(text: string): Promise<{ result: ImportResult; takesOver: boolean; summary: string }> {
    await this.init();
    const storage = this.storage;
    if (!storage) throw new Error("Local storage is not available.");
    const data = readHistoryText(text);
    const hasHistory = (await storage.listConversations()).length + (await storage.listGroups()).length > 0;
    const plan = planImport(data, this.profile, hasHistory);
    const result = await storage.importHistory(data, MAX_CUSTOM_STICKERS);
    if (plan.takesOver) {
      this.profile = plan.profile;
      saveProfile(plan.profile);
    }
    const parts = [
      `${result.conversations + result.groups} chat${result.conversations + result.groups === 1 ? "" : "s"}`,
      `${result.messages} message${result.messages === 1 ? "" : "s"}`,
      ...(result.stickers ? [`${result.stickers} sticker${result.stickers === 1 ? "" : "s"}`] : []),
    ];
    const summary = `Added ${parts.join(", ")}${result.skipped ? `; ${result.skipped} already here` : ""}.`;
    return { result, takesOver: plan.takesOver, summary };
  }

  private moveTransport() {
    return {
      send: (peerId: string, data: string) => this.sendOnChannel(peerId, data),
      waitForDrain: (peerId: string) => this.waitForDrain(peerId, 256 * 1024),
    };
  }

  /** Old device: offer this browser's history to the device that scans the QR code. */
  startMove(): MoveSender {
    this.moveSender?.cancel();
    this.moveSender = new MoveSender({
      transport: this.moveTransport(),
      bundle: () => this.exportJSON({ type: "all" }),
      onChange: () => this.emit(),
    });
    this.emit();
    return this.moveSender;
  }

  cancelMove(): void {
    this.moveSender?.cancel();
    this.moveSender = null;
    this.emit();
  }

  /** New device: expect history from the device whose QR code carried `secret`. */
  expectMove(secret: string): void {
    this.moveReceiver = new MoveReceiver({
      transport: this.moveTransport(),
      secret,
      apply: async (text) => (await this.importHistory(text)).summary,
      onChange: () => this.emit(),
    });
    // Peers already connected get asked straight away.
    for (const [peerId, pair] of this.pairs) {
      if (this.linkReady(peerId)) this.moveReceiver.handlePeerOpen(peerId);
    }
    this.emit();
  }

  dismissMoveReceiver(): void {
    this.moveReceiver = null;
    this.emit();
  }

  downloadExport(filename: string, json: string): void {
    downloadJSON(filename, json);
  }

  private storageError(operation: string, error: unknown): void {
    note(`storage:${operation}`);
    this.storageWarning = `Local storage problem (${operation}). Messages may not be durable.`;
    this.events.onStorageError?.(operation, error);
    this.emit();
  }

  private notice(text: string): void {
    this.log = [text, ...this.log].slice(0, 12);
    this.events.onNotice?.(text);
    this.emit();
  }

  private emit(): void {
    // Offers are actionable only while waiting for consent.
    if (this.files || this.groupFiles) {
      this.offers = this.offers.filter(
        (offer) =>
          this.files?.record(offer.id)?.state === "waiting" ||
          this.groupFiles?.record(offer.id)?.state === "waiting",
      );
    }
    this.events.onChange?.();
  }
}
