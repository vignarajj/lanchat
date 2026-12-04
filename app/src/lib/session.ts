// Browser session wiring: signaling + peer pairs + durable messaging + file
// transfers. The Svelte shell talks to this controller; protocol and storage
// rules stay in the headless modules.

import { SignalingClient, type SignalingState } from "./signaling.ts";
import { PeerPair, type ChannelState } from "./peer.ts";
import { PROTOCOL_VERSION, type PeerInfo } from "@protocol";
import { openLanChatDB, type OpenDbOptions } from "./db.ts";
import { IdbChatStorage } from "./idb-storage.ts";
import type { ChatStorage, Conversation, FileRecord, MessageRecord } from "./storage.ts";
import { Messenger, type RemotePeer } from "./messaging.ts";
import {
  FileTransferManager,
  TRANSFER_HIGH_WATER,
  type FileSource,
} from "./files.ts";
import { DataControls, downloadJSON } from "./data-controls.ts";
import { loadProfile, saveProfile, updateProfile, type Profile } from "./profile.ts";

export { PROTOCOL_VERSION, RECONNECT_WINDOW_MS } from "./signaling.ts";
export type { SignalingState, ChannelState, PeerInfo, Conversation, MessageRecord, FileRecord, RemotePeer };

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
}

export class LanChatSession {
  readonly signaling = new SignalingClient();
  profile: Profile;
  storage: ChatStorage | null;
  messenger: Messenger | null = null;
  files: FileTransferManager | null = null;
  controls: DataControls | null = null;

  phase: SignalingState = "connecting";
  stateDetail = "";
  self: { id: string; nick: string } | null = null;
  room = "";
  peers: PeerInfo[] = [];
  channelStates: Record<string, ChannelState> = {};
  error: { code: string; message: string } | null = null;
  taken = "";
  log: string[] = [];
  storageWarning = "";
  offers: FileRecord[] = [];

  private readonly pairs = new Map<string, PeerPair>();
  private readonly events: SessionEvents;
  private readonly openDbOptions: OpenDbOptions;
  private dbReady: Promise<void> | null = null;
  private roomReady: Promise<void> = Promise.resolve();

  constructor(options: SessionOptions = {}) {
    this.profile = options.profile ?? loadProfile();
    this.storage = options.storage ?? null;
    this.openDbOptions = options.openDb ?? {};
    this.events = options.events ?? {};
    this.wireSignaling();
  }

  async init(): Promise<void> {
    if (this.storage) return;
    if (!this.dbReady) {
      this.dbReady = (async () => {
        try {
        const db = await openLanChatDB({
          ...this.openDbOptions,
          onBlocked: () => {
            this.storageWarning = "Database upgrade blocked — close other LAN Chat tabs and reload.";
            this.events.onStorageError?.("openDB", new Error("blocked"));
            this.emit();
          },
          onBlocking: () => {
            this.storageWarning = "A newer LAN Chat tab needs this one closed to upgrade storage.";
            this.emit();
          },
          onTerminated: () => {
            this.storageWarning = "Local storage connection was lost — reload to continue.";
            this.emit();
          },
        });
        this.storage = new IdbChatStorage(db);
        if (this.storageWarning) {
          this.storageWarning = "";
          this.emit();
        }
        try {
          if (typeof navigator !== "undefined") await navigator.storage?.persist?.();
        } catch {
          // Best-effort only; the storage caveat is documented in the UI.
        }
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
      this.phase = phase;
      this.stateDetail = detail ?? "";
      this.emit();
    };
    this.signaling.onJoined = (msg) => {
      this.self = { id: msg.id, nick: msg.nick };
      this.room = msg.room;
      this.peers = msg.peers;
      this.error = null;
      this.startRoom(msg.room);
      this.syncPairs(msg.peers);
      this.emit();
    };
    this.signaling.onPeers = (msg) => {
      if (this.phase !== "online") return;
      this.peers = msg.peers;
      this.syncPairs(msg.peers);
      this.emit();
    };
    this.signaling.onRelay = (msg) => {
      const pair = this.pairs.get(msg.from.id);
      if (msg.kind === "sdp") void pair?.handleDescription(msg.payload);
      else if (msg.kind === "ice") void pair?.handleCandidate(msg.payload);
    };
    this.signaling.onError = (code, message) => {
      this.error = { code, message };
      this.emit();
    };
    this.signaling.onTaken = (message) => {
      this.taken = message;
      this.phase = "dead";
      this.stateDetail = message;
      this.emit();
    };
  }

  private startRoom(room: string): void {
    if (this.messenger && this.room === room) return;
    this.messenger?.dispose();
    this.files?.dispose();
    if (!this.storage) return;
    this.messenger = new Messenger({
      storage: this.storage,
      profile: this.profile,
      room,
      transport: {
        isOpen: (peerId) => this.pairs.get(peerId)?.channelState === "open",
        send: (peerId, data) => this.sendOnChannel(peerId, data),
      },
      events: {
        onChange: () => this.emit(),
        onStorageError: (op, error) => this.storageError(op, error),
        onNotice: (text) => this.notice(text),
      },
    });
    this.files = new FileTransferManager({
      storage: this.storage,
      profile: this.profile,
      room,
      transport: {
        isOpen: (peerId) => this.pairs.get(peerId)?.channelState === "open",
        send: (peerId, data) => this.sendOnChannel(peerId, data),
        bufferedAmount: (peerId) => this.pairs.get(peerId)?.dataChannel?.bufferedAmount ?? 0,
        waitForDrain: (peerId) => this.waitForDrain(peerId),
        maxMessageSize: (peerId) => this.pairs.get(peerId)?.maxMessageSize ?? 0,
      },
      peerForConversation: (conversationId) => this.messenger?.peerIdForConversation(conversationId),
      peerProfileId: (peerId) => this.messenger?.getPeer(peerId)?.profileId,
      events: {
        onChange: () => this.emit(),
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
        onComplete: () => this.emit(),
        onStorageError: (op, error) => this.storageError(op, error),
        onNotice: (text) => this.notice(text),
      },
    });
    this.controls = new DataControls(this.storage, this.messenger, this.files);
    this.roomReady = this.messenger.init().catch((error) => {
      this.storageError("init", error);
    });
  }

  private sendOnChannel(peerId: string, data: string | ArrayBuffer): boolean {
    const channel = this.pairs.get(peerId)?.dataChannel;
    if (!channel || channel.readyState !== "open") return false;
    try {
      if (typeof data === "string") channel.send(data);
      else channel.send(data);
      return true;
    } catch {
      return false;
    }
  }

  private waitForDrain(peerId: string): Promise<void> {
    const channel = this.pairs.get(peerId)?.dataChannel;
    if (!channel || channel.readyState !== "open") return Promise.resolve();
    if (channel.bufferedAmount <= TRANSFER_HIGH_WATER / 2) return Promise.resolve();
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

  private syncPairs(roster: PeerInfo[]): void {
    if (!this.self) return;
    for (const [id, pair] of [...this.pairs]) {
      if (!roster.some((p) => p.id === id)) {
        pair.dispose();
        this.pairs.delete(id);
        delete this.channelStates[id];
        this.messenger?.handlePeerClose(id);
        this.files?.handlePeerClose(id);
      }
    }
    for (const peer of roster) {
      if (peer.id === this.self.id || this.pairs.has(peer.id)) continue;
      const pair = new PeerPair(this.signaling, peer.id, this.self.id, {
        onChannelState: (id, state) => {
          this.channelStates = { ...this.channelStates, [id]: state };
          this.log = [`channel ${state} → ${id}`, ...this.log].slice(0, 12);
          if (state === "closed" || state === "failed") {
            this.messenger?.handlePeerClose(id);
            this.files?.handlePeerClose(id);
          }
          this.emit();
        },
        onOpen: (id, channel) => {
          channel.bufferedAmountLowThreshold = 256 * 1024;
          this.messenger?.announce(id);
        },
        onData: (id, data) => {
          const messenger = this.messenger;
          const files = this.files;
          // Preserve frame order while the room's history loads.
          void this.roomReady.then(() => {
            if (this.messenger !== messenger || this.files !== files) return;
            if (typeof data === "string") messenger?.receive(id, data);
            files?.receive(id, data);
          });
        },
        onLog: (line) => {
          this.log = [line, ...this.log].slice(0, 12);
          this.emit();
        },
      });
      this.pairs.set(peer.id, pair);
      if (this.self.id > peer.id) pair.offer();
    }
  }

  async join(url: string, roomCode: string, nick: string): Promise<void> {
    await this.init();
    this.error = null;
    this.taken = "";
    this.log = [];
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
    await this.roomReady;
    this.signaling.connect(url, roomCode, this.profile.nick, this.profile.id);
    this.emit();
  }

  leave(): void {
    this.signaling.stop();
    for (const pair of this.pairs.values()) pair.dispose();
    this.pairs.clear();
    this.messenger?.dispose();
    this.files?.dispose();
    this.messenger = null;
    this.files = null;
    this.controls = null;
    this.peers = [];
    this.channelStates = {};
    this.self = null;
    this.room = "";
    this.phase = "connecting";
    this.emit();
  }

  async openDirectWithPeer(peerId: string): Promise<Conversation | undefined> {
    const peer = this.messenger?.getPeer(peerId);
    if (!peer || !this.messenger) return undefined;
    return this.messenger.openDirect(peer.profileId, peer.nick, peer.avatar);
  }

  async acceptOffer(transferId: string): Promise<void> {
    await this.files?.accept(transferId);
    this.offers = this.offers.filter((f) => f.id !== transferId);
    this.emit();
  }

  async declineOffer(transferId: string): Promise<void> {
    await this.files?.decline(transferId, "declined");
    this.offers = this.offers.filter((f) => f.id !== transferId);
    this.emit();
  }

  async updateProfile(patch: { nick?: string; avatar?: string }): Promise<void> {
    this.profile = updateProfile(this.profile, patch);
    saveProfile(this.profile);
    if (this.messenger) this.messenger.profile = this.profile;
    if (this.files) this.files.profile = this.profile;
    // Refresh peers' view of our name/avatar.
    if (this.messenger) {
      for (const peer of this.peers) {
        if (this.pairs.get(peer.id)?.channelState === "open") this.messenger.announce(peer.id);
      }
    }
    this.emit();
  }

  async sendFile(conversationId: string, source: FileSource, blob?: Blob): Promise<FileRecord | undefined> {
    const peerId = this.messenger?.peerIdForConversation(conversationId);
    if (!peerId || !this.files) throw new Error("peer is offline");
    return this.files.sendFile(conversationId, peerId, source, blob);
  }

  async listFiles(conversationId: string): Promise<FileRecord[]> {
    return (await this.storage?.listFiles(conversationId)) ?? [];
  }

  async exportJSON(scope: { type: "all" } | { type: "chat"; conversationId: string }): Promise<string> {
    if (!this.controls) throw new Error("storage not ready");
    return this.controls.exportJSON(scope);
  }

  downloadExport(filename: string, json: string): void {
    downloadJSON(filename, json);
  }

  private storageError(operation: string, error: unknown): void {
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
    if (this.files) {
      this.offers = this.offers.filter((offer) => this.files?.record(offer.id)?.state === "waiting");
    }
    this.events.onChange?.();
  }
}