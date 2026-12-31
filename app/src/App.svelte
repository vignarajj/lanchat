<script lang="ts">
  import { hearOtherTabs, loadLockMinutes, saveBeforeLock, tellOtherTabs, watchForLock } from "./lib/app-lock.ts";
  import { decryptBackup, encryptBackup, isEncryptedBackup } from "./lib/backup-crypto.ts";
  import LockScreen from "./lib/LockScreen.svelte";
  import PassphraseDialog from "./lib/PassphraseDialog.svelte";
  import { EXPORT_ACCOUNT } from "./lib/passphrase.ts";
  import { eraseNotes, kindOf, newNote, saveNote } from "./lib/notes-db.ts";
  import { byListOrder, PINS_MAX } from "./lib/pins.ts";
  import type { AppPayload } from "./lib/app-message.ts";
  import Backdrop from "./lib/Backdrop.svelte";
  import { applyAppearance, loadAppearance } from "./lib/appearance.ts";
  import { onMount, tick, untrack } from "svelte";
  import {
    LanChatSession,
    PROTOCOL_VERSION,
    type ChannelState,
    type Conversation,
    type FileRecord,
    type GroupRecord,
    type MessageRecord,
    type PeerInfo,
    type RemotePeer,
    type StatusRecord,
    type SignalingState,
    type RoomControlsState,
    type Announcement,
  } from "./lib/session.ts";
  import type { CustomSticker } from "./lib/storage.ts";
  import type { LinkCard, Sticker } from "./lib/wire.ts";
  import { fetchLinkCard } from "./lib/links.ts";
  import { loadTheme, saveTheme, applyTheme, type ThemePref } from "./lib/theme.ts";
  import type { DeviceInfo } from "./lib/device-identity.ts";
  import { profileSaved } from "./lib/profile.ts";
  import { downloadBlob, downloadJSON } from "./lib/data-controls.ts";
  import { makeReport, reportName } from "./lib/diagnostics.ts";
  import { clearRecentRooms, forgetRoom, rememberRoom } from "./lib/recent-rooms.ts";
  import { clearKnownPeople, forgetPeople, offlinePeople, rememberPeople, type KnownPerson } from "./lib/known-people.ts";
  import { loadSidebarCollapsed, saveSidebarCollapsed } from "./lib/sidebar.ts";
  import { forgetAdminToken } from "./lib/admin-api.ts";
  import { clearResume, loadResume, saveResume, type Resume } from "./lib/resume.ts";
  import { roomFromSearch } from "./lib/invite.ts";
  import { AiService } from "./lib/ai-service.ts";
  import { admin } from "./lib/admin.svelte.ts";
  import { defaultSignalingUrl } from "./lib/signaling.ts";
  import { brand } from "./lib/brand.svelte.ts";
  import { moveSecretFromHash, type MoveReceiveState, type MoveSendState } from "./lib/move.ts";
  import { preloadScreens, screens } from "./lib/screens.ts";
  import LoadFailed from "./lib/LoadFailed.svelte";
  import JoinCard from "./lib/JoinCard.svelte";
  import type { PinEntry } from "./lib/signaling.ts";
  import ChatList from "./lib/ChatList.svelte";
  import { searchMessages, type SearchHit } from "./lib/search.ts";
  import ConfirmDialog from "./lib/ConfirmDialog.svelte";
  import StatusStrip from "./lib/StatusStrip.svelte";
  import Icon, { type IconName } from "./lib/Icon.svelte";
  import Logo from "./lib/Logo.svelte";
  import Avatar from "./lib/Avatar.svelte";
  import type { IncomingBatch } from "./lib/files.ts";
  import { carriesFiles } from "./lib/send-files.ts";
  import { DIRECT_OFFER_TTL_MS } from "./lib/files.ts";
  import { OFFER_TTL_MS } from "./lib/wire.ts";
  import { notifyWanted, offerHeadline, showNotification } from "./lib/offer-alert.ts";
  import FileOfferCard from "./lib/FileOfferCard.svelte";

  const session = new LanChatSession({
    events: {
      onChange: () => sync(),
      onNotice: (text) => {
        notice = text;
      },
    },
  });

  type View = {
    phase: SignalingState;
    stateDetail: string;
    self: { id: string; nick: string } | null;
    room: string;
    peers: PeerInfo[];
    channelStates: Record<string, ChannelState>;
    stuckLinks: Record<string, true>;
    /** `room` is set when the server wants a PIN, so the join form can name the room again. */
    error: { code: string; message: string; room?: string } | null;
    taken: string;
    storageWarning: string;
    storageNotice: boolean;
    storagePersisted: boolean | null;
    offers: FileRecord[];
    batches: IncomingBatch[];
    log: string[];
    roomState: RoomControlsState;
    announcement: Announcement | null;
    joinRequests: { id: string; nick: string }[];
    lockEnabled: boolean;
    unlock: ((passphrase: string) => Promise<boolean>) | null;
  };

  let view = $state<View>(snapshot());
  let profile = $state(session.profile);
  // A never-saved profile has a generated placeholder nick: ask for a name.
  // Joining saves it, so re-read after a sync (leaving, or being removed,
  // brings the join form back with the name filled in).
  let hasChosenName = $state(profileSaved());
  let conversations = $state<Conversation[]>([]);
  let groups = $state<GroupRecord[]>([]);
  // Bring-your-own-model AI assist (0.7). Off unless the operator allows it.
  const ai = new AiService();
  let statuses = $state<StatusRecord[]>([]);
  let messages = $state<MessageRecord[]>([]);
  let files = $state<FileRecord[]>([]);
  let deviceInfo = $state<Record<string, DeviceInfo>>({});
  let identityProblems = $state<Record<string, string>>({});
  async function compareDevice(id: string, code: string) {
    try {
      await session.confirmDevice(id, code);
    } catch { notice = "Could not save verification. Compare the codes again."; }
  }

  function resetDevice(id: string) {
    confirm = {
      title: "Remove the verified badge?",
      body: "This device will still be recognized. You can compare codes again in People.",
      label: "Remove verification",
      action: async () => session.forgetDevice(id),
    };
  }

  let profiles = $state<Record<string, RemotePeer>>({});
  let online = $state(false);
  /** Direct conversations whose person is connected, for the list's dots. */
  let onlineChats = $state<ReadonlySet<string>>(new Set());
  let typing = $state(false);
  let tab = $state<"chats" | "groups" | "people" | "files" | "notes" | "settings">("chats");
  let copied = $state(false);
  let activeId = $state<string | null>(null);
  let filter = $state("");
  let mobileChat = $state(false);
  /** The chat list and the open chat sit side by side (the same width as the lg: classes below). */
  const sideBySide = typeof matchMedia !== "undefined" ? matchMedia("(min-width: 64rem)") : null;
  let wide = $state(sideBySide?.matches ?? true);
  let themePref = $state<ThemePref>(loadTheme());
  let collapsed = $state(loadSidebarCollapsed());
  let notice = $state("");
  let showGroupCreate = $state(false);
  let showInvite = $state(false);
  // The admin's screen is a page of its own, at /admin. Nothing else in the app leads to it.
  const atAdminPath = (): boolean => typeof location !== "undefined" && /^\/admin\/?$/.test(location.pathname);
  let showAdmin = $state(atAdminPath());
  function closeAdmin(): void {
    showAdmin = false;
    if (atAdminPath()) history.replaceState(null, "", "/");
  }
  // `view` is replaced on every update; only entering or leaving counts here.
  const inRoom = $derived(view.self !== null);
  // A reload goes straight back into the room, past the join screen that
  // would otherwise ask the server about its admin.
  $effect(() => {
    if (inRoom) untrack(() => void admin.refresh(session.serverUrl));
  });
  // Signing in while inside a room takes up its admin controls.
  $effect(() => {
    const token = admin.token;
    if (token && inRoom) untrack(() => session.signaling.claimAdmin(token));
  });
  // History move (0.5 phase 8).
  let showMove = $state(false);
  let moveSecret = $state("");
  let moveSend = $state<MoveSendState | null>(null);
  let moveReceive = $state<MoveReceiveState | null>(null);
  let importing = $state(false);
  let customStickers = $state<CustomSticker[]>([]);
  /** postedAt of the announcement the person closed; a newer one shows again. */
  let dismissedAnnouncement = $state<number | null>(null);
  let showStatusComposer = $state(false);
  let statusViewer = $state<string | null>(null);
  let confirm = $state<null | { title: string; body: string; label: string; action: () => Promise<void> }>(null);
  let draftTimer: ReturnType<typeof setTimeout> | null = null;
  let fileRefresh = 0;

  /** The room to go back to after a reload. An invite to another room wins. */
  function roomToResume(): Resume | null {
    if (moveSecretFromHash(location.hash) || !profileSaved()) return null;
    const saved = loadResume();
    const invited = roomFromSearch(location.search);
    return saved && (!invited || invited === saved.room) ? saved : null;
  }
  // Read before the first render, so a reload never flashes the join form.
  let resuming = $state<Resume | null>(roomToResume());
  /** A room that could not be rejoined, left in the join form's code box. */
  let failedRoom = $state("");
  /** My announcement from before the refresh, to pin again once I am the owner. */
  let toRepin = "";

  $effect(() => {
    if (!view.self || !view.room || resuming) return;
    // A tab that lost its seat to another one must not take it back by itself.
    if (view.taken) clearResume();
    else {
      const mine = view.announcement?.author === profile.id ? view.announcement.text : toRepin;
      saveResume({ url: session.serverUrl, room: view.room, tab, chat: activeId, chatOpen: mobileChat, pinned: view.lockEnabled ? "" : mine });
    }
  });

  /** Called on every change while a reload is being undone. */
  function continueResume(): void {
    const saved = resuming;
    if (!saved) return;
    if (view.self) {
      resuming = null;
      toRepin = saved.pinned;
      const known = [...conversations, ...groups].some((c) => c.id === saved.chat);
      if (saved.tab === "chats" && saved.chat && known) {
        openConversation(saved.chat);
        mobileChat = saved.chatOpen;
      } else {
        tab = saved.tab;
      }
    } else if (view.taken || view.phase === "dead") {
      // Kept: reloading again retries.
      resuming = null;
      failedRoom = saved.room;
    } else if (view.error && view.phase === "idle") {
      // The room turned us away (locked, full, passcode, removed).
      resuming = null;
      failedRoom = saved.room;
      clearResume();
    }
  }

  /** Rejoining cannot even start: show the join form with the code filled in. */
  function abandonResume(): void {
    if (!resuming) return;
    failedRoom = resuming.room;
    resuming = null;
  }

  async function cancelResume(): Promise<void> {
    failedRoom = resuming?.room ?? "";
    resuming = null;
    clearResume();
    await session.leave();
    sync();
  }

  const activeDirect = $derived(conversations.find((c) => c.id === activeId) ?? null);
  const activeGroup = $derived(groups.find((g) => g.id === activeId) ?? null);
  const activeConversation = $derived(
    activeDirect ?? (activeGroup ? groupAsConversation(activeGroup) : null),
  );
  // A chat counts as read only while it is on screen: not after going back to the list on a phone,
  // and not while another tab of the app is showing.
  const onScreen = $derived(tab === "chats" && (wide || mobileChat) ? activeId : null);
  const joinedAs = $derived(view.self?.id);
  $effect(() => {
    // Also after a rejoin, which is when a restored chat first has a manager to tell.
    void joinedAs;
    const id = onScreen;
    const group = id?.startsWith("grp:") ?? false;
    void session.groupManager?.setActive(group ? id : null);
    void session.messenger?.setActive(group ? null : id);
  });
  const chatList = $derived(
    [...conversations, ...groups.map(groupAsConversation)].sort(byListOrder),
  );

  async function togglePin(): Promise<void> {
    const chat = chatList.find((c) => c.id === activeId);
    if (!chat) return;
    if (chat.pinnedAt === undefined && chatList.filter((c) => c.pinnedAt !== undefined).length >= PINS_MAX) {
      notice = `You can pin ${PINS_MAX} chats. Unpin one first.`;
      return;
    }
    const pinnedAt = chat.pinnedAt === undefined ? Date.now() : undefined;
    try {
      if (chat.id.startsWith("grp:")) await session.groupManager?.setPinned(chat.id, pinnedAt);
      else await session.messenger?.setPinned(chat.id, pinnedAt);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
    }
    sync();
  }
  const hits = $derived.by(() => {
    if (filter.trim() === "") return [];
    return searchMessages(
      chatList.map((chat) => ({
        id: chat.id,
        messages: (chat.id.startsWith("grp:") ? session.groupManager?.getMessages(chat.id) : session.messenger?.getMessages(chat.id)) ?? [],
      })),
      filter,
    );
  });
  /** The message a search result asked for, until the chat has shown it. */
  let jumpTo = $state<string | null>(null);
  function openHit(hit: SearchHit): void {
    jumpTo = hit.messageId;
    openConversation(hit.conversationId);
  }
  // One question at a time: a batch first, then single files.
  const batch = $derived(view.batches[0] ?? null);
  const offer = $derived(view.offers[0] ?? null);
  const incoming = $derived(
    batch
      ? {
          id: batch.id,
          conversationId: batch.conversationId,
          files: batch.files,
          refused: batch.refused,
          expiresAt: batch.expiresAt,
          windowMs: DIRECT_OFFER_TTL_MS,
        }
      : offer
        ? {
            id: offer.id,
            conversationId: offer.conversationId,
            files: [offer],
            refused: [],
            // Group files keep the shorter wait.
            expiresAt: offer.createdAt + (offer.conversationId.startsWith("grp:") ? OFFER_TTL_MS : DIRECT_OFFER_TTL_MS),
            windowMs: offer.conversationId.startsWith("grp:") ? OFFER_TTL_MS : DIRECT_OFFER_TTL_MS,
          }
        : null,
  );
  const offerFrom = $derived(
    incoming ? (chatList.find((c) => c.id === incoming.conversationId)?.nick ?? "") : "",
  );
  // A waiting offer shows in the tab title, and as a notification when away.
  const incomingId = $derived(incoming?.id ?? null);
  $effect(() => {
    if (!incomingId) return;
    const { headline, names } = untrack(() => ({
      headline: offerHeadline(offerFrom, incoming!.files.length),
      names: incoming!.files.map((file) => file.name).join(", "),
    }));
    offerTitle = headline;
    const note = document.hidden && notifyWanted() ? showNotification(headline, names, incomingId) : undefined;
    return () => {
      offerTitle = "";
      note?.close();
    };
  });
  let offerTitle = $state("");
  $effect(() => {
    document.title = offerTitle ? `${offerTitle} · ${brand.name}` : brand.name;
  });
  // The tab icon follows the logo, and goes back to the built-in one with it.
  const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  const builtinIcon = favicon?.getAttribute("href") ?? "";
  $effect(() => {
    favicon?.setAttribute("href", brand.logo ?? builtinIcon);
  });
  const totalUnread = $derived(chatList.reduce((sum, c) => sum + c.unread, 0));
  const peerCount = $derived(Math.max(0, view.peers.length - 1));
  const roomAttendance = $derived(peerCount === 0 ? "Only you so far" : `${peerCount} ${peerCount === 1 ? "other person" : "other people"} here`);

  /** What people call the room: its name when it has one, else its code. */
  const roomTitle = $derived(view.roomState.name ?? view.room);

  type Tab = "chats" | "groups" | "people" | "files" | "notes" | "settings";
  const NAV: { id: Tab; label: string; icon: IconName }[] = [
    { id: "chats", label: "Chats", icon: "chats" },
    { id: "groups", label: "Groups", icon: "groups" },
    { id: "people", label: "People", icon: "people" },
    { id: "files", label: "Files", icon: "file" },
    { id: "notes", label: "Notes", icon: "note" },
    { id: "settings", label: "Settings", icon: "settings" },
  ];

  $effect(() => {
    // Notices are informational: let them fade on their own.
    if (!notice) return;
    const timer = setTimeout(() => (notice = ""), 6_000);
    return () => clearTimeout(timer);
  });

  function groupAsConversation(group: GroupRecord): Conversation {
    return {
      id: group.id,
      peerId: group.hostId,
      nick: group.name,
      avatar: group.photo ?? "",
      room: group.room,
      createdAt: group.createdAt,
      updatedAt: group.lastMessageAt,
      lastMessageAt: group.lastMessageAt,
      lastPreview: group.lastPreview,
      unread: group.unread,
      draft: group.draft,
      pinnedAt: group.pinnedAt,
    };
  }

  function snapshot(): View {
    return {
      phase: session.phase,
      stateDetail: session.stateDetail,
      self: session.self,
      room: session.room,
      peers: session.peers,
      channelStates: session.channelStates,
      stuckLinks: session.stuckLinks,
      error: session.error,
      taken: session.taken,
      storageWarning: session.storageWarning,
      storageNotice: session.storageNoticeDue,
      storagePersisted: session.storagePersisted,
      offers: session.offers,
      batches: session.files?.pendingBatches ?? [],
      log: session.log,
      roomState: session.roomState,
      announcement: session.announcements?.current ?? null,
      joinRequests: session.joinRequests,
      lockEnabled: session.lockEnabled,
      unlock: session.unlock,
    };
  }

  /** Room-scoped UI goes away with the room (leaving, or being removed by the owner). */
  function resetRoomUi(): void {
    showInvite = false;
    showGroupCreate = false;
    showStatusComposer = false;
    statusViewer = null;
    confirm = null;
    activeId = null;
    mobileChat = false;
    tab = "chats";
    dismissedAnnouncement = null;
  }

  // What was last written to the recent rooms, so a sync writes only changes.
  let rememberedAs = "";
  let rememberedCode = "";

  /** Keep the room for the join screen, with enough to recognise it by. */
  function noteRoom(): void {
    const people = view.peers.filter((p) => p.id !== view.self?.id).map((p) => p.nick);
    const key = JSON.stringify([view.room, view.roomState.name, people]);
    if (key === rememberedAs) return;
    rememberedAs = key;
    rememberedCode = view.room;
    rememberRoom({ code: view.room, name: view.roomState.name, people });
  }

  // Past joiners, so People can list them while they are offline.
  let offline = $state.raw<KnownPerson[]>([]);
  let notedPeople = "";

  function notePeople(): void {
    const self = view.self;
    if (!self || !view.room) {
      offline = [];
      notedPeople = "";
      return;
    }
    const others = view.peers.filter((p) => p.id !== self.id);
    const online = others.flatMap((p) => {
      const known = profiles[p.id];
      return known ? [{ profileId: known.profileId, nick: known.nick, avatar: known.avatar }] : [];
    });
    const { members, removed } = view.roomState;
    const key = JSON.stringify([view.room, self.nick, others.map((p) => p.nick), online, members, removed]);
    if (key === notedPeople) return;
    notedPeople = key;
    const known = rememberPeople(view.room, { online, members, removed, selfId: session.profile.id });
    // The roster names people before their profile arrives.
    // My own name too: an older entry under it is me from another browser or before my data was cleared.
    offline = offlinePeople(known, [...online, ...others, self]);
  }

  async function messageOffline(person: KnownPerson): Promise<void> {
    try {
      const conversation = await session.messenger?.openDirect(person.profileId, person.nick, person.avatar);
      sync();
      if (conversation) openConversation(conversation.id);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
    }
  }

  /** Codes after which this room must not be offered again. */
  const roomIsGone = (code: string | undefined): boolean => code === "removed" || code === "room-deleted";

  function askDeleteRoom(): void {
    confirm = {
      title: `Delete room ${roomTitle}?`,
      body: "Everyone is signed out of it and the code stops working. Chats and files stay on each person's device.",
      label: "Delete room",
      action: async () => session.deleteRoom(),
    };
  }

  function sync(): void {
    const wasInRoom = view.self !== null;
    view = snapshot();
    if (view.self && view.room) noteRoom();
    else {
      rememberedAs = "";
      // No point offering a room that will turn this browser away. The reason
      // arrives just after the room is left, so this is not tied to leaving.
      if (roomIsGone(view.error?.code) && rememberedCode) {
        forgetRoom(rememberedCode);
        forgetPeople(rememberedCode);
        rememberedCode = "";
      }
    }
    customStickers = session.stickers;
    moveSecret = session.moveSender?.secret ?? "";
    moveSend = session.moveSender ? { ...session.moveSender.state } : null;
    moveReceive = session.moveReceiver ? { ...session.moveReceiver.state } : null;
    if (wasInRoom && view.self === null) resetRoomUi();
    if (!hasChosenName) hasChosenName = profileSaved();
    profile = session.profile;
    conversations = session.messenger?.listConversations() ?? [];
    groups = session.groupManager?.listGroups() ?? [];
    onlineChats = new Set(conversations.filter((c) => session.messenger?.isPeerOnline(c.id)).map((c) => c.id));
    const nextProfiles: Record<string, RemotePeer> = {};
    for (const peer of session.peers) {
      const remote = session.messenger?.getPeer(peer.id);
      if (remote) nextProfiles[peer.id] = remote;
    }
    profiles = nextProfiles;
    identityProblems = Object.fromEntries(session.identityProblems);
    deviceInfo = session.identity?.contacts() ?? {};
    notePeople();
    statuses = session.statusManager?.list(session.room) ?? [];
    if (statusViewer && !statuses.some((s) => s.authorId === statusViewer)) statusViewer = null;
    if (activeId?.startsWith("grp:")) {
      const group = groups.find((g) => g.id === activeId);
      if (!group) {
        activeId = null;
        messages = [];
        files = [];
        online = false;
        typing = false;
      } else {
        messages = session.groupManager?.getMessages(activeId) ?? [];
        online = group.state === "active" && group.members.some((m) => m.profileId !== session.profile.id && !m.left && session.isProfileOnline(m.profileId));
        typing = (session.groupManager?.typingNames(activeId).length ?? 0) > 0;
        void refreshFiles(activeId);
      }
    } else if (activeId && session.messenger) {
      messages = session.messenger.getMessages(activeId);
      online = session.messenger.isPeerOnline(activeId);
      typing = session.messenger.isTyping(activeId);
      void refreshFiles(activeId);
    } else {
      messages = [];
      files = [];
      online = false;
      typing = false;
    }
    if (tab === "files") void refreshAllFiles();
    if (!view.self && roomIsGone(view.error?.code)) clearResume();
    continueResume();
    // The server says who owns the room just after letting us in.
    if (toRepin && view.self && view.roomState.owner !== null) {
      const text = toRepin;
      toRepin = "";
      if (session.isOwner) session.postAnnouncement(text);
    }
  }

  // The Files list: every chat's files, read again as transfers move.
  let allFiles = $state.raw<FileRecord[]>([]);
  let allFilesRefresh = 0;

  async function refreshAllFiles(): Promise<void> {
    const token = ++allFilesRefresh;
    const list = (await session.storage?.listAllFiles()) ?? [];
    if (token === allFilesRefresh) allFiles = list;
  }

  $effect(() => {
    if (tab === "files") untrack(() => void refreshAllFiles());
  });

  function askRemoveFile(file: FileRecord): void {
    confirm = {
      title: `Remove ${file.name}?`,
      body: "It is deleted from this browser, including its place in the chat. A copy you saved stays where you saved it.",
      label: "Remove",
      action: async () => {
        await session.removeFile(file);
        await refreshAllFiles();
      },
    };
  }

  async function refreshFiles(conversationId: string): Promise<void> {
    const token = ++fileRefresh;
    const list = await session.listFiles(conversationId);
    if (token === fileRefresh && activeId === conversationId) files = list;
  }

  let previewsEnabled = $state(false);
  onMount(() => {
    // Only the serving origin can make previews. Fail closed on older or offline servers.
    void fetch("/health", { cache: "no-store" })
      .then((res) => res.ok ? res.json() : null)
      .then((status) => { previewsEnabled = status?.linkPreviews === true; })
      .catch(() => { previewsEnabled = false; });
    applyTheme(themePref);
    applyAppearance(loadAppearance());
    preloadScreens();
    void ai.init();
    // Opened from a "move to another device" QR code: the secret is in the
    // fragment (never sent to the server). Keep it in memory only.
    const secret = moveSecretFromHash(location.hash);
    if (secret) {
      session.expectMove(secret);
      history.replaceState(null, "", location.pathname + location.search);
    }
    void session
      .init()
      .then(() => session.loadStickers())
      .then(() => {
        sync();
        if (resuming) return join(resuming.url, resuming.room, session.profile.nick, undefined, undefined, true);
      })
      .catch((error) => {
        notice = `Local storage unavailable: ${error instanceof Error ? error.message : String(error)}`;
        abandonResume();
        sync();
      });
    const media = typeof matchMedia !== "undefined" ? matchMedia("(prefers-color-scheme: dark)") : null;
    const onChange = () => applyTheme(themePref);
    media?.addEventListener?.("change", onChange);
    const onWidth = () => (wide = sideBySide?.matches ?? true);
    sideBySide?.addEventListener?.("change", onWidth);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void session.statusManager?.cleanupExpired().then(sync);
        session.resumeConnections();
      }
    };
    const onOnline = () => session.resumeConnections();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onOnline);
    return () => {
      media?.removeEventListener?.("change", onChange);
      sideBySide?.removeEventListener?.("change", onWidth);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onOnline);
    };
  });

  // App lock. Hidden at once, then reloaded, which leaves no key or message in the page.
  let locking = $state(false);
  async function lockNow(tellOthers = true): Promise<void> {
    if (locking || !session.lockEnabled || session.unlock) return;
    locking = true;
    forgetForLock();
    if (tellOthers) tellOtherTabs("lock");
    await Promise.allSettled([saveBeforeLock(), flushDraft()]);
    location.reload();
  }
  /** What outlives the page in this tab and would still be of use to someone at the lock screen. */
  function forgetForLock(): void {
    notice = "";
    forgetAdminToken();
    const saved = loadResume();
    if (saved?.pinned) saveResume({ ...saved, pinned: "" });
  }
  const transferring = (): boolean => session.files?.transferring === true || session.groupFiles?.transferring === true;
  /** Locking stops a transfer. That is asked first: once locking has begun nothing may call it off. */
  let confirmLock = $state(false);
  function askLock(): void {
    if (transferring()) confirmLock = true;
    else void lockNow();
  }
  // A browser may keep a page it left and show it again on Back, keys and all.
  function pageLeft(): void {
    if (!session.lockEnabled) return;
    // Started before anything is hidden, while the note or draft being typed is still here.
    void saveBeforeLock();
    void flushDraft();
    locking = true;
    forgetForLock();
  }
  // After a crash the browser can bring a tab back without its page ever having been left.
  $effect(() => {
    if (view.unlock) forgetForLock();
  });
  function pageBack(event: PageTransitionEvent): void {
    if (event.persisted && locking) location.reload();
  }
  $effect(() => {
    if (!view.lockEnabled || view.unlock) return;
    return watchForLock({
      minutes: () => loadLockMinutes(),
      busy: transferring,
      lock: () => void lockNow(false),
    });
  });

  // The lock may have been turned on in another tab since this one opened.
  $effect(() => hearOtherTabs((message) => {
    void session.refreshLock().then(() => {
      if (message === "lock") void lockNow(false);
    });
  }));

  async function changeAppLock(current: string | null, next: string | null): Promise<void> {
    await session.setLock(current, next);
    tellOtherTabs("changed");
  }

  async function eraseLocked(): Promise<void> {
    await session.eraseLocked();
    clearRecentRooms();
    clearKnownPeople();
    clearResume();
    forgetAdminToken();
    location.reload();
  }

  /** Reload so every chat and manager starts from the merged history. */
  function reloadSoon(): void {
    setTimeout(() => {
      // Back to the join screen: rejoining by itself could take the seat from
      // the device the history came from.
      void session.leave().finally(() => {
        view = snapshot();
        clearResume();
        location.reload();
      });
    }, 2_500);
  }

  /** An encrypted export waiting for its passphrase. */
  let lockedImport = $state.raw<string | null>(null);

  async function importFile(file: File): Promise<void> {
    if (importing) return;
    let text: string;
    try {
      text = await file.text();
    } catch {
      notice = "That file could not be read.";
      return;
    }
    if (isEncryptedBackup(text)) lockedImport = text;
    else await importText(text);
  }

  async function importText(text: string): Promise<void> {
    if (importing) return;
    importing = true;
    try {
      const { summary, takesOver } = await session.importHistory(text);
      notice = `${summary}${takesOver ? " This browser now uses the profile from that history." : ""} Reloading…`;
      reloadSoon();
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
      importing = false;
    }
    sync();
  }

  function openMove(): void {
    session.startMove();
    showMove = true;
    sync();
  }

  function closeMove(): void {
    showMove = false;
    session.cancelMove();
    sync();
  }

  // New device: once the history is merged, reload as the moved profile.
  let moveReloading = false;
  $effect(() => {
    if (moveReceive?.phase !== "done" || moveReloading) return;
    moveReloading = true;
    reloadSoon();
  });

  // Requests this member has just answered, until the server confirms and the prompt goes.
  let answering = $state<string[]>([]);
  function answerRequest(id: string, approve: boolean): void {
    answering = [...answering, id];
    session.decideJoinRequest(id, approve);
  }
  $effect(() => {
    const open = new Set(view.joinRequests.map((r) => r.id));
    if (answering.some((id) => !open.has(id))) answering = answering.filter((id) => open.has(id));
  });

  async function join(
    url: string,
    room: string,
    nick: string,
    passcode?: string,
    admit?: string,
    resumed = false,
    pins?: PinEntry,
  ): Promise<void> {
    try {
      await session.join(url, room, nick, passcode, admit, resumed, pins);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
      abandonResume();
    }
    sync();
  }

  function askRemove(peerId: string, nick: string): void {
    confirm = {
      title: `Remove ${nick} from the room?`,
      body: "They leave the room now and cannot rejoin it with this browser. Your chats with them stay in this browser.",
      label: "Remove",
      action: async () => session.removeFromRoom(peerId),
    };
  }

  function askLeave(): void {
    confirm = {
      title: `Leave room ${roomTitle}?`,
      body: "You can rejoin with the same code. Your chat history stays in this browser. Your groups carry on without you in the room.",
      label: "Leave room",
      action: leave,
    };
  }

  async function copyRoom(): Promise<void> {
    try {
      await navigator.clipboard.writeText(view.room);
      copied = true;
      setTimeout(() => (copied = false), 1_600);
    } catch {
      notice = `Room code: ${view.room}`;
    }
  }

  function retryConnection(): void {
    session.taken = "";
    session.signaling.retry();
    sync();
  }

  function toggleSidebar(): void {
    collapsed = !collapsed;
    saveSidebarCollapsed(collapsed);
  }

  async function searchShortcut(event: KeyboardEvent): Promise<void> {
    if (!view.self || !(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== "k") return;
    if (document.querySelector('[aria-modal="true"]') || event.defaultPrevented) return;
    event.preventDefault();
    tab = "chats";
    mobileChat = false;
    await tick();
    const field = document.querySelector<HTMLInputElement>("#workspace-search");
    field?.focus();
    field?.select();
  }

  function selectTab(item: Tab): void {
    if (item !== "chats") filter = "";
    tab = item;
    if (item !== "chats") mobileChat = false;
  }

  async function leave(): Promise<void> {
    await session.leave();
    sync();
    // After the sync, so nothing still showing the room can save it again.
    clearResume();
  }

  function openConversation(id: string): void {
    activeId = id;
    mobileChat = true;
    tab = "chats";
    if (id.startsWith("grp:")) void session.groupManager?.setActive(id);
    else void session.messenger?.setActive(id);
    sync();
  }

  async function openPeer(peerId: string): Promise<void> {
    try {
      const conversation = await session.openDirectWithPeer(peerId);
      if (!conversation) {
        notice = "Peer identity is still connecting — try again in a moment.";
        return;
      }
      openConversation(conversation.id);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
    }
  }

  function send(text: string, link?: LinkCard, rich?: string): Promise<boolean> {
    return sendMessage(text, { ...(link ? { link } : {}), ...(rich ? { rich } : {}) });
  }

  function sendApp(app: AppPayload, text: string): Promise<boolean> {
    return sendMessage(text, { app });
  }

  async function sendMessage(text: string, options: { link?: LinkCard; rich?: string; app?: AppPayload }): Promise<boolean> {
    const id = activeId;
    if (!id) return false;
    try {
      const sent = id.startsWith("grp:")
        ? await session.groupManager?.sendText(id, text, options)
        : await session.messenger?.sendText(id, text, options);
      if (!sent || sent.error === "storage") {
        notice = sent ? "Couldn’t save the message. Check device storage and try again." : "Chat unavailable. Try again in a moment.";
        return false;
      }
      return true;
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      sync();
    }
  }

  /** Save text or a code block to your own notes. */
  async function keepNote(body: string, code?: { lang: string }): Promise<void> {
    try {
      const kind = code && kindOf(body) !== "json" ? "code" : kindOf(body);
      await saveNote(newNote(body, { kind, lang: code?.lang ?? "" }));
      notice = "Saved to notes.";
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
    }
  }

  async function sendSticker(sticker: Sticker): Promise<void> {
    if (!activeId) return;
    try {
      await session.sendSticker(activeId, sticker);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
    }
    sync();
  }

  async function setTimer(after: number): Promise<void> {
    if (!activeId) return;
    try {
      await session.setDisappearing(activeId, after);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
    }
    sync();
  }

  async function addSticker(file: File): Promise<void> {
    await session.addSticker(file); // errors show in the picker
    sync();
  }

  async function deleteSticker(id: string): Promise<void> {
    await session.deleteSticker(id);
    sync();
  }

  async function retry(messageId: string): Promise<void> {
    if (activeId?.startsWith("grp:")) await session.groupManager?.retry(messageId);
    else await session.messenger?.retry(messageId);
    sync();
  }

  async function cancelQueued(messageId: string): Promise<void> {
    await session.messenger?.cancelQueued(messageId);
    sync();
  }

  // Drafts are saved shortly after typing stops. A pending one is written at
  // once when the person leaves the chat (another tab, another chat), so the
  // chat they come back to never shows the older text.
  let pendingDraft: { id: string; text: string } | null = null;

  async function flushDraft(): Promise<void> {
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = null;
    const pending = pendingDraft;
    pendingDraft = null;
    if (!pending) return;
    // Refresh the lists after saving: a chat reopened later reads its draft
    // from them.
    const saving = pending.id.startsWith("grp:")
      ? session.groupManager?.setDraft(pending.id, pending.text)
      : session.messenger?.setDraft(pending.id, pending.text);
    await saving?.then(sync).catch(() => {
      notice = "Couldn’t save this draft on the device. Copy it before leaving the chat.";
    });
  }

  function saveDraft(text: string): void {
    const id = activeId;
    if (!id) return;
    pendingDraft = { id, text };
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(flushDraft, 300);
  }

  async function attach(chosen: File[], via: "picker" | "drop"): Promise<boolean> {
    const id = activeId;
    if (!id) return false;
    const group = id.startsWith("grp:");
    if (group && chosen.length > 1) {
      notice = "Groups take one file at a time.";
      return false;
    }
    // Several files, or ones that arrived by a drop or paste, are looked over first.
    if (!group && (chosen.length > 1 || via === "drop")) {
      const peerId = session.messenger?.peerIdForConversation(id);
      if (!peerId) notice = "They are offline.";
      else openSendSheet(chosen, [peerId]);
      return peerId !== undefined && peerId !== null;
    }
    let offered = true;
    try {
      await session.sendFile(id, chosen[0]!, chosen[0]!);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
      offered = false;
    }
    sync();
    return offered;
  }

  // Choosing files and who gets them.
  let sendSheet = $state.raw<{ files: File[]; peerIds: string[] } | null>(null);
  let peerFileInput = $state<HTMLInputElement | null>(null);
  let pickingFor = "";

  function openSendSheet(chosen: File[], peerIds: string[]): void {
    sendSheet = { files: chosen, peerIds };
  }

  function chooseFilesFor(peerId: string): void {
    pickingFor = peerId;
    peerFileInput?.click();
  }

  function pickedForPeer(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const chosen = Array.from(input.files ?? []);
    input.value = "";
    if (chosen.length > 0) openSendSheet(chosen, [pickingFor]);
  }

  async function sendToPeople(chosen: File[], peerIds: string[]): Promise<void> {
    sendSheet = null;
    const sent: string[] = [];
    // Each person is a transfer of their own; one failing does not stop the rest.
    await Promise.all(
      peerIds.map(async (peerId) => {
        try {
          const conversation = await session.openDirectWithPeer(peerId);
          if (!conversation) throw new Error("that person is still connecting");
          await session.sendFiles(conversation.id, chosen.map((file) => ({ source: file, blob: file })));
          sent.push(conversation.id);
        } catch (error) {
          notice = error instanceof Error ? error.message : String(error);
        }
      }),
    );
    sync();
    if (peerIds.length === 1 && sent[0]) openConversation(sent[0]);
    else if (sent.length > 1) notice = `Offered to ${sent.length} people. Each one has to accept.`;
  }

  // A file dropped beside a target must not make the browser open it.
  function keepPage(event: DragEvent): void {
    if (carriesFiles(event.dataTransfer)) event.preventDefault();
  }

  async function answerIncoming(id: string, accept: boolean): Promise<void> {
    if (id === batch?.id) {
      session.answerBatch(id, accept);
      sync();
    } else await (accept ? acceptFile(id) : declineFile(id));
  }

  async function acceptFile(id: string): Promise<void> {
    await session.acceptOffer(id);
    sync();
  }

  async function declineFile(id: string): Promise<void> {
    await session.declineOffer(id);
    sync();
  }

  async function cancelFile(id: string): Promise<void> {
    await session.cancelTransfer(id);
    sync();
  }

  async function retryFile(id: string): Promise<void> {
    try {
      const result = await session.retryTransfer(id);
      if (!result) notice = "Reselect the file to retry — the original is no longer in memory.";
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
    }
    sync();
  }

  async function createGroup(name: string, memberProfileIds: string[]): Promise<void> {
    if (!session.groupManager) throw new Error("storage not ready");
    const group = await session.groupManager.createGroup(name, memberProfileIds);
    showGroupCreate = false;
    openConversation(group.id);
  }

  async function publishStatus(file: File, caption: string): Promise<void> {
    if (!session.statusManager) throw new Error("storage not ready");
    await session.statusManager.publish(file, caption);
    sync();
  }

  async function downloadFile(id: string): Promise<void> {
    const record = files.find((f) => f.id === id) ?? (await session.storage?.getFile(id));
    const blob = record && (await session.fileBlob(record).catch(() => undefined));
    if (!record || !blob) {
      notice = "File bytes are no longer stored locally.";
      return;
    }
    // A large download may still be reading the link after a second.
    downloadBlob(record.name, blob, record.onDisk ? 10 * 60_000 : undefined);
  }

  function askClearConversation(): void {
    if (!activeConversation) return;
    const id = activeConversation.id;
    const isGroup = id.startsWith("grp:");
    confirm = {
      title: isGroup ? `Leave ${activeConversation.nick}?` : `Clear conversation with ${activeConversation.nick}?`,
      body: isGroup
        ? "You leave the group and its messages are removed from this device. The others are told, and keep their copies."
        : "Removes local messages, drafts and file copies for this chat. Profile and theme are kept. Other people keep their copies.",
      label: isGroup ? "Leave group" : "Clear chat",
      action: async () => {
        await session.controls?.clearConversation(id);
        if (activeId === id) activeId = null;
        mobileChat = false;
      },
    };
  }

  function askClearAll(): void {
    confirm = {
      title: "Clear all local history?",
      body: "Removes every conversation, message, draft, note and stored file from this browser, and forgets earlier rooms. Profile and theme are kept. Other people keep their copies.",
      label: "Clear everything",
      action: async () => {
        await session.controls?.clearAll();
        await eraseNotes().catch(() => {
          notice = "Your notes could not be removed. Try again.";
        });
        clearRecentRooms();
        clearKnownPeople();
        rememberedAs = "";
        activeId = null;
        mobileChat = false;
      },
    };
  }

  /** An export waiting for its passphrase. */
  let exporting = $state.raw<{ name: string; scope: { type: "all" } | { type: "chat"; conversationId: string } } | null>(null);

  async function saveExport(passphrase: string | null): Promise<void> {
    if (!exporting) return;
    const { name, scope } = exporting;
    const json = await session.exportJSON(scope);
    const day = new Date().toISOString().slice(0, 10);
    if (passphrase === null) session.downloadExport(`${name}-${day}.json`, json);
    else session.downloadExport(`${name}-${day}.encrypted.json`, await encryptBackup(json, passphrase));
    exporting = null;
  }

  function exportAll(): void {
    exporting = { name: "lanchat-export", scope: { type: "all" } };
  }

  /** The problem report: connections and errors only, saved for the person to send on. */
  async function saveReport(): Promise<void> {
    const now = Date.now();
    const snapshot = await session.diagnosticsSnapshot();
    downloadJSON(reportName(now), await makeReport({ version: __APP_VERSION__, protocol: PROTOCOL_VERSION }, snapshot, now));
  }

  function exportConversation(): void {
    if (!activeConversation) return;
    const safeName = activeConversation.nick.replace(/[^a-z0-9_-]+/gi, "_").slice(0, 32) || "chat";
    exporting = { name: `lanchat-${safeName}`, scope: { type: "chat", conversationId: activeConversation.id } };
  }

  function setTheme(pref: ThemePref): void {
    themePref = pref;
    saveTheme(pref);
    applyTheme(pref);
  }

  const locked = $derived(locking || view.unlock !== null);

  const stateLabel: Record<SignalingState, string> = {
    idle: "Not connected",
    connecting: "Connecting",
    online: "Connected",
    reconnecting: "Reconnecting",
    dead: "Disconnected",
  };
  const stateDot: Record<SignalingState, string> = {
    idle: "bg-ink-faint",
    connecting: "bg-warn animate-pulse",
    online: "bg-good",
    reconnecting: "bg-warn animate-pulse",
    dead: "bg-bad",
  };
</script>

<svelte:window
  onkeydown={searchShortcut}
  onbeforeunload={(event) => { if (session.files?.transferring && !locking) event.preventDefault(); }}
  onpagehide={pageLeft}
  onpageshow={pageBack}
  ondragover={keepPage}
  ondrop={keepPage}
/>

<input bind:this={peerFileInput} type="file" multiple class="hidden" onchange={pickedForPeer} />

{#snippet roomPill(compact: boolean)}
  <button
    class="group flex min-w-0 items-center gap-2 rounded-full border border-line-strong py-1 pr-1.5 pl-3 text-xs transition hover:border-ink-faint hover:bg-surface-2"
    onclick={copyRoom}
    title="Copy room code"
    aria-label={`Room ${view.roomState.name ? `${view.roomState.name}, code ${view.room}` : view.room}, ${stateLabel[view.phase]}. Copy room code`}
  >
    <span class="size-2 shrink-0 rounded-full {stateDot[view.phase]}"></span>
    {#if !compact}<span class="text-ink-dim">{stateLabel[view.phase]}</span>{/if}
    {#if view.roomState.name}
      <!-- A phone's top bar is narrow, so the code goes under the name there instead of beside it. -->
      <span class="flex min-w-0 {compact ? 'flex-col items-start leading-tight' : 'items-center gap-2'}">
        <span class="{compact ? 'max-w-28' : 'max-w-40'} truncate font-semibold" title={view.roomState.name}>{view.roomState.name}</span>
        <span class="font-mono tracking-[0.18em] text-ink-dim {compact ? 'text-[10px]' : ''}">{view.room}</span>
      </span>
    {:else}
      <span class="font-mono font-semibold tracking-[0.18em]">{view.room}</span>
    {/if}
    <span class="grid size-6 shrink-0 place-items-center {copied ? 'text-good' : 'text-ink-dim'}">
      <Icon name={copied ? "check" : "copy"} size={13} stroke={2} />
    </span>
  </button>
{/snippet}

{#snippet pageHeader(title: string, subtitle: string)}
  <div class="min-w-0">
    <h1 class="text-2xl font-semibold tracking-tight">{title}</h1>
    <p class="mt-1 text-sm text-ink-dim">{subtitle}</p>
  </div>
{/snippet}

<div class="lan-app isolate flex h-[var(--visible-height,100dvh)] bg-surface-0 text-ink">
  <Backdrop quiet={!!view.self} />
  {#if locked}
    <LockScreen onunlock={locking ? null : view.unlock} onerase={eraseLocked} />
  {:else if !view.self && resuming}
    <div class="grid flex-1 place-items-center p-6 text-center">
      <div class="flex flex-col items-center gap-3" role="status">
        <Logo px={56} />
        <h1 class="max-w-full truncate text-2xl font-semibold tracking-tight">{brand.name}</h1>
        <p class="flex items-center gap-2 text-sm text-ink-dim">
          <Icon name="retry" size={16} class="animate-spin [animation-duration:1.2s]" />
          Rejoining room <span class="font-mono font-semibold tracking-[0.18em] text-ink">{resuming.room}</span>
        </p>
        <button class="btn btn-secondary mt-2" onclick={cancelResume}>Cancel</button>
      </div>
    </div>
  {:else if !view.self && showAdmin}
    <!-- The admin's page: the screen below is all there is. -->
    <div class="flex min-h-0 flex-1"></div>
  {:else if !view.self}
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <JoinCard
        phase={view.phase}
        stateDetail={view.stateDetail ?? ""}
        error={view.error}
        taken={view.taken}
        initialNick={hasChosenName || view.phase !== "idle" ? profile.nick : ""}
        profileId={profile.id}
        initialCode={view.error?.room ?? failedRoom}
        storageWarning={view.storageWarning}
        moveNotice={moveReceive
          ? moveReceive.phase === "failed"
            ? moveReceive.error
            : "Join the room to receive your chats from your other device. Any name will do: your own comes with the history."
          : ""}
        {themePref}
        ontheme={setTheme}
        onjoin={(url, room, nick, passcode, admit, pins) => join(url, room, nick, passcode, admit, false, pins)}
        prove={(text) => session.prove(text)}
        onreport={saveReport}
      />
    </div>
  {:else}
    <aside class="workspace-rail hidden shrink-0 flex-col items-center overflow-y-auto md:flex" class:collapsed aria-label="Sidebar">
      <button class="rail-brand" onclick={() => selectTab("chats")} aria-label={brand.name} title={brand.name}>
        <Logo px={34} />
      </button>
      <nav class="flex w-full flex-col gap-1" aria-label="Main">
        {#each NAV as item (item.id)}
          <button class="rail-item" aria-current={tab === item.id ? "page" : undefined}
            title={item.label} aria-label={item.label} onclick={() => selectTab(item.id)}>
            <Icon name={item.icon} size={22} stroke={tab === item.id ? 2.1 : 1.75} />
            <span class:sr-only={collapsed}>{item.label}</span>
            {#if item.id === "chats" && totalUnread > 0}
              <span class="count absolute top-0 right-0 px-1 text-[10px] leading-4">{totalUnread}</span>
            {/if}
          </button>
        {/each}
      </nav>
      <div class="mt-auto grid w-full justify-items-center gap-1 border-t border-line pt-3">
        <button onclick={() => selectTab("settings")} title={profile.nick} aria-label="My profile">
          <Avatar avatar={profile.avatar} nick={profile.nick} px={32} />
        </button>
        <button class="icon-btn" onclick={toggleSidebar} title={collapsed ? "Expand menu" : "Collapse menu"}
          aria-label={collapsed ? "Expand menu" : "Collapse menu"}>
          <Icon name={collapsed ? "panel-open" : "panel-close"} size={18} />
        </button>
        <button class="icon-btn icon-btn-danger" onclick={askLeave} title="Leave room" aria-label="Leave room">
          <Icon name="logout" size={18} />
        </button>
      </div>
    </aside>

    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      {#if tab !== "chats" || !wide}
        <div class="workspace-tone hidden min-h-14 shrink-0 items-center gap-3 px-5 md:flex">
          <span class="min-w-0 flex-1 truncate font-bold">{brand.name}</span>
          <span class="hidden text-xs text-ink-dim lg:inline">{roomAttendance}</span>
          {@render roomPill(false)}
          <button class="btn btn-secondary btn-sm" onclick={() => (showInvite = true)}>
            <Icon name="qr" size={16} /> Invite with QR code
          </button>
        </div>
      {/if}
      <!-- Mobile header (the open chat brings its own) -->
      {#if !(tab === "chats" && mobileChat)}
        <header class="workspace-tone flex flex-wrap items-center gap-1.5 border-b border-line px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 md:hidden">
          <Logo px={30} />
          <span class="min-w-0 grow basis-18 truncate font-semibold tracking-tight whitespace-nowrap">{brand.name}</span>
          <div class="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
            {@render roomPill(true)}
            <button class="icon-btn" onclick={() => (showInvite = true)} aria-label="Invite with QR code" title="Invite with QR code">
              <Icon name="qr" size={18} />
            </button>
            <button class="icon-btn icon-btn-danger" onclick={askLeave} aria-label="Leave room" title="Leave room">
              <Icon name="logout" size={18} />
            </button>
          </div>
        </header>
      {/if}

      {#if view.phase === "reconnecting" || view.phase === "dead"}
        <div
          class="banner mx-3 mt-3 animate-rise md:mx-6 {view.phase === 'dead' ? 'banner-bad' : 'banner-warn'}"
          role="status"
        >
          <span class="banner-icon">
            <Icon name={view.phase === "dead" ? "alert" : "retry"} size={18} class={view.phase === "reconnecting" ? "animate-spin [animation-duration:1.6s]" : ""} />
          </span>
          <span class="min-w-0 flex-1">
            {#if view.taken}
              This room was opened in another tab or on another device.
            {:else if view.error?.code === "version-mismatch"}
              The server was updated. Reload this page to carry on.
            {:else if view.phase === "dead"}
              Lost connection to the room server.
            {:else}
              Can't reach the room server. Keep chatting with people who are already connected; it
              will keep trying.
            {/if}
          </span>
          {#if view.phase === "reconnecting"}
            <button class="btn btn-sm" onclick={() => session.signaling.nudge()}>
              <Icon name="retry" size={14} /> Try now
            </button>
          {/if}
          {#if view.phase === "dead" && view.error?.code === "version-mismatch"}
            <button class="btn btn-primary btn-sm" onclick={() => location.reload()}>
              <Icon name="retry" size={14} /> Reload
            </button>
          {:else if view.phase === "dead"}
            <button
              class="btn btn-primary btn-sm"
              onclick={retryConnection}
            >
              <Icon name="retry" size={14} /> {view.taken ? "Use here" : "Retry"}
            </button>
          {/if}
        </div>
      {/if}

      {#if view.announcement && dismissedAnnouncement !== view.announcement.postedAt}
        <div
          class="banner banner-info mx-3 mt-3 animate-rise items-start! md:mx-6"
          role="status"
          aria-label="Room announcement"
        >
          <span class="banner-icon mt-0.5"><Icon name="megaphone" size={18} /></span>
          <span class="max-h-24 min-w-0 flex-1 overflow-y-auto break-words whitespace-pre-wrap">{view.announcement.text}</span>
          <button
            class="icon-btn size-7"
            aria-label="Hide announcement"
            onclick={() => (dismissedAnnouncement = view.announcement?.postedAt ?? null)}
          >
            <Icon name="x" size={15} />
          </button>
        </div>
      {/if}

      {#each view.joinRequests as request (request.id)}
        <div
          class="banner banner-info mx-3 mt-3 animate-rise flex-wrap md:mx-6"
          role="status"
          aria-label="Join request"
        >
          <span class="banner-icon"><Icon name="people" size={18} /></span>
          <span class="min-w-0 flex-1 basis-52">
            <span class="font-semibold break-words">{request.nick}</span> wants to join this room.
            <span class="block text-xs text-ink-dim">Anyone in the room can answer.</span>
          </span>
          <span class="ml-auto flex shrink-0 gap-2">
            <button
              class="btn btn-secondary btn-sm shrink-0"
              disabled={answering.includes(request.id)}
              onclick={() => answerRequest(request.id, false)}
            >
              Decline
            </button>
            <button
              class="btn btn-primary btn-sm shrink-0"
              disabled={answering.includes(request.id)}
              onclick={() => answerRequest(request.id, true)}
            >
              Let in
            </button>
          </span>
        </div>
      {/each}

      {#if view.storageWarning}
        <p class="banner banner-warn mx-3 mt-3 md:mx-6" role="alert">
          <span class="banner-icon"><Icon name="database" size={18} /></span>
          {view.storageWarning}
        </p>
      {:else if view.storageNotice}
        <div class="banner banner-info mx-3 mt-3 flex-wrap md:mx-6" role="status">
          <span class="banner-icon"><Icon name="database" size={18} /></span>
          <span class="min-w-0 flex-1 basis-56">This browser may clear your chats when space runs low. Export a backup.</span>
          <span class="ml-auto flex max-w-full flex-wrap justify-end gap-2">
            <button type="button" class="btn btn-primary btn-sm" onclick={exportAll}>Export all chats</button>
            <button type="button" class="btn btn-sm" onclick={() => session.dismissStorageNotice()}>Not now</button>
          </span>
        </div>
      {/if}

      <main class="min-h-0 flex-1 {tab === 'chats' ? '' : 'overflow-y-auto'}">
        {#if tab === "chats"}
          <!-- Side by side only from lg: below that the sidebar and list leave the chat too narrow. -->
          <div class="grid h-full min-h-0 min-w-0 lg:grid-cols-[18rem_minmax(0,1fr)] xl:grid-cols-[19rem_minmax(0,1fr)]">
            <div class="workspace-list min-h-0 min-w-0 border-r border-line {mobileChat ? 'hidden lg:flex' : 'flex'} flex-col">
              {#if wide}
                <div class="shrink-0 px-4 pt-4 pb-1">
                  <div class="flex items-center gap-2">
                    <h1 class="min-w-0 flex-1 truncate text-xl font-bold tracking-tight">{brand.name}</h1>
                    <button class="icon-btn" onclick={() => (showInvite = true)} title="Invite with QR code" aria-label="Invite with QR code">
                      <Icon name="qr" size={21} />
                    </button>
                  </div>
                  {#if view.roomState.name}
                    <p class="truncate pt-1 font-semibold" title={view.roomState.name}>{view.roomState.name}</p>
                  {/if}
                  <div class="flex items-center gap-3">
                    <button class="flex items-center gap-1.5 py-1 tracking-wide {view.roomState.name ? 'text-xs text-ink-dim' : 'font-semibold'}" onclick={copyRoom}
                      aria-label={`Copy room code ${view.room}`} title="Copy room code">
                      {view.roomState.name ? `Code ${view.room}` : view.room}
                      <Icon name={copied ? "check" : "copy"} size={13} />
                      {#if view.roomState.locked || view.roomState.passcode}
                        <span title={view.roomState.locked ? "Room locked" : "Passcode needed to join"}><Icon name="lock" size={14} /></span>
                      {/if}
                    </button>
                    <span class="flex items-center gap-1.5 text-xs text-ink-dim">
                      <span class="size-2 rounded-full {stateDot[view.phase]}"></span>{stateLabel[view.phase]}
                    </span>
                  </div>
                  <div class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-dim">
                    <span>{roomAttendance}</span>
                    <button class="py-1 font-medium text-ink hover:underline" onclick={() => (showInvite = true)}>Invite with QR code</button>
                  </div>
                </div>
              {/if}
              <ChatList
                conversations={chatList}
                online={onlineChats}
                {activeId}
                {filter}
                {hits}
                onhit={openHit}
                onfilter={(value) => (filter = value)}
                onselect={openConversation}
                onempty={() => selectTab("people")}
                ongroup={() => (showGroupCreate = true)}
              >
                <StatusStrip
                  {statuses}
                  selfId={session.profile.id}
                  selfAvatar={profile.avatar}
                  selfNick={profile.nick}
                  onview={(authorId) => (statusViewer = authorId)}
                  onadd={() => (showStatusComposer = true)}
                />
              </ChatList>
            </div>
            <div class="min-h-0 min-w-0 {mobileChat ? 'flex' : 'hidden lg:flex'} flex-col">
              {#if activeConversation}
                {#await screens.chat() then m}
                  <m.default
                    {ai}
                    onaisettings={() => (tab = "settings")}
                    conversation={activeConversation}
                    {jumpTo}
                    onjumped={() => (jumpTo = null)}
                    {messages}
                    {deviceInfo}
                    {files}
                    group={activeGroup}
                    selfProfileId={session.profile.id}
                    selfNick={session.profile.nick}
                    selfAvatar={profile.avatar}
                    selfId={view.self.id}
                    {online}
                    {typing}
                    attachDisabled={!!activeId?.startsWith("grp:") &&
                      session.groupFiles?.activeOutgoingId !== null && session.groupFiles?.activeOutgoingId !== undefined}
                    onback={() => (mobileChat = false)}
                    onsend={send}
                    {previewsEnabled}
                    visible={onScreen === activeId}
                    onlinkpreview={(url, signal) => fetchLinkCard(url, { signal })}
                    onretry={retry}
                    oncancelqueued={cancelQueued}
                    ontyping={() => {
                      if (!activeId) return;
                      if (activeId.startsWith("grp:")) session.groupManager?.notifyTyping(activeId);
                      else session.messenger?.notifyTyping(activeId);
                    }}
                    ondraft={saveDraft}
                    onflushdraft={flushDraft}
                    onattach={attach}
                    onaccept={acceptFile}
                    ondecline={declineFile}
                    oncancel={cancelFile}
                    onretryfile={retryFile}
                    ondownload={downloadFile}
                    onloadfile={(file: FileRecord) => session.fileBlob(file)}
                    onclear={askClearConversation}
                    ongroupinfo={async (patch) => {
                      if (activeId && session.groupManager) await session.groupManager.updateInfo(activeId, patch);
                      sync();
                    }}
                    onexport={exportConversation}
                    stickers={customStickers}
                    onsticker={sendSticker}
                    onaddsticker={addSticker}
                    ondeletesticker={deleteSticker}
                    ontimer={setTimer}
                    onapp={sendApp}
                    onpin={togglePin}
                    onsavenote={keepNote}
                    isPinned={chatList.some((c) => c.id === activeId && c.pinnedAt !== undefined)}
                  />
                {:catch}
                  <LoadFailed />
                {/await}
              {:else}
                <div class="grid flex-1 place-items-center p-8 text-center">
                  <div class="max-w-xs animate-fade">
                    <span class="chip mx-auto size-16 rounded-2xl!"><Icon name="chats" size={30} /></span>
                    <h2 class="mt-4 text-lg font-semibold tracking-tight">{chatList.length ? "Pick a conversation" : "Welcome to " + roomTitle}</h2>
                    <p class="mt-1 text-sm text-ink-dim">
                      {peerCount === 0 ? "Invite someone on your Wi-Fi to start chatting." : "Start a direct message or create a group with people in this room."}
                    </p>
                    <button
                      class="btn btn-primary mt-5"
                      onclick={() => peerCount ? selectTab("people") : (showInvite = true)}
                    >
                      <Icon name={peerCount ? "people" : "qr"} size={16} /> {peerCount ? "People in " + roomTitle : "Invite someone"}
                    </button>
                  </div>
                </div>
              {/if}
            </div>
          </div>
        {:else if tab === "groups"}
          <div class="mx-auto w-full max-w-2xl px-4 py-5 md:px-8 md:py-8">
            <div class="flex items-start justify-between gap-4">
              {@render pageHeader("Groups", "Chat with several people at once. A group carries on when anyone is away.")}
              <button
                class="btn btn-primary shrink-0"
                onclick={() => (showGroupCreate = true)}
              >
                <Icon name="plus" size={16} stroke={2.2} /> New group
              </button>
            </div>
            <div class="mt-5 -mx-2">
              <ChatList
                conversations={groups.map(groupAsConversation)}
                {activeId}
                {filter}
                kind="groups"
                onfilter={(value) => (filter = value)}
                onselect={openConversation}
                onempty={() => (showGroupCreate = true)}
              />
            </div>
          </div>
        {:else if tab === "files"}
          <div class="mx-auto w-full max-w-2xl px-4 py-5 md:px-8 md:py-8">
            {#await screens.files() then m}
              <m.default
                files={allFiles}
                names={Object.fromEntries([...conversations.map((c) => [c.id, c.nick]), ...groups.map((g) => [g.id, g.name])])}
                onsave={downloadFile}
                onremove={askRemoveFile}
              />
            {:catch}
              <LoadFailed />
            {/await}
          </div>
        {:else if tab === "notes"}
          <div class="mx-auto w-full max-w-2xl px-4 py-5 md:px-8 md:py-8">
            {@render pageHeader("Notes", "Only on this device. Nothing here is ever sent.")}
            <div class="mt-5">
              {#await screens.notes() then m}
                <m.default />
              {:catch}
                <LoadFailed />
              {/await}
            </div>
          </div>
        {:else if tab === "people"}
          <div class="mx-auto w-full max-w-2xl px-4 py-5 md:px-8 md:py-8">
            {#await screens.people() then m}
              <m.default
                peers={view.peers}
                selfId={view.self.id}
                selfAvatar={profile.avatar}
                room={view.room}
                channelStates={view.channelStates}
                stuckLinks={view.stuckLinks}
                onretrylinks={() => session.resumeConnections()}
                {profiles}
                {deviceInfo}
                {identityProblems}
                onverify={compareDevice}
                onresetdevice={resetDevice}
                {offline}
                onmessageoffline={messageOffline}
                {copied}
                oncopy={copyRoom}
                oninvite={() => (showInvite = true)}
                onmessage={openPeer}
                onsendfiles={chooseFilesFor}
                ondropfiles={(peerId, dropped) => openSendSheet(dropped, [peerId])}
                onnewgroup={() => (showGroupCreate = true)}
                roomState={view.roomState}
                announcement={view.announcement}
                onlock={(locked) => session.setRoomLocked(locked)}
                onpasscode={(passcode) => session.setRoomPasscode(passcode)}
                onname={(name) => session.setRoomName(name)}
                onvisible={(visible) => session.setRoomVisible(visible)}
                onannounce={(text) => session.postAnnouncement(text)}
                onclearannounce={() => session.clearAnnouncement()}
                onremove={askRemove}
                ondelete={askDeleteRoom}
              />
            {:catch}
              <LoadFailed />
            {/await}
          </div>
        {:else}
          <div class="mx-auto w-full max-w-2xl px-4 py-5 md:px-8 md:py-8">
            {#await screens.settings() then m}
              <m.default
                {profile}
                {themePref}
                storageWarning={view.storageWarning}
                storagePersisted={view.storagePersisted}
                {ai}
                onsave={(patch) => session.updateProfile(patch)}
                ontheme={setTheme}
                lockEnabled={view.lockEnabled}
                onlockchange={changeAppLock}
                onlock={askLock}
                onexport={exportAll}
                onclear={askClearAll}
                onimport={importFile}
                onmove={openMove}
                onreport={saveReport}
                onchangepin={(pin, newPin) => session.changePin(pin, newPin)}
              />
            {:catch}
              <LoadFailed />
            {/await}
          </div>
        {/if}
      </main>

      <!-- Mobile tab bar -->
      {#if !(tab === "chats" && mobileChat)}
        <nav
          class="grid grid-cols-6 border-t border-line bg-surface-1 pb-[env(safe-area-inset-bottom)] md:hidden"
          aria-label="Main"
        >
          {#each NAV as item (item.id)}
            <button
              class="relative flex min-w-0 flex-col items-center gap-1 py-2 text-[11px] {tab === item.id ? 'font-semibold text-ink' : 'text-ink-dim'}"
              aria-current={tab === item.id ? "page" : undefined}
              onclick={() => selectTab(item.id)}
            >
              <span class="grid h-7 w-11 max-w-full place-items-center rounded-full transition-colors {tab === item.id ? 'bg-accent text-accent-ink' : ''}">
                <Icon name={item.icon} size={19} />
              </span>
              {item.label}
              {#if item.id === "chats" && totalUnread > 0}
                <span class="count absolute top-0.5 left-[calc(50%+12px)] min-w-4 px-1 text-[10px] leading-4 ring-2 ring-surface-1">
                  {totalUnread}
                </span>
              {/if}
            </button>
          {/each}
        </nav>
      {/if}
    </div>
  {/if}
</div>

{#if locked}
  <!-- Nothing from the open app stays over the lock screen. -->
{:else if exporting}
  <PassphraseDialog
    account={EXPORT_ACCOUNT}
    title="Export chats"
    body="The file is encrypted with this passphrase. It cannot be recovered, so keep it somewhere safe. Pictures and other files are not in the export."
    create
    confirmLabel="Save encrypted"
    plainLabel="Save without encryption"
    onsubmit={saveExport}
    onplain={() => void saveExport(null)}
    oncancel={() => (exporting = null)}
  />
{:else if lockedImport !== null}
  {@const text = lockedImport}
  <PassphraseDialog
    account={EXPORT_ACCOUNT}
    title="Open an encrypted export"
    body="Enter the passphrase this file was saved with."
    confirmLabel="Import"
    onsubmit={async (passphrase) => {
      const json = await decryptBackup(text, passphrase);
      lockedImport = null;
      await importText(json);
    }}
    oncancel={() => (lockedImport = null)}
  />
{/if}

{#if showAdmin && !locked}
  {#await screens.admin() then m}
    <m.default serverUrl={session.serverUrl || defaultSignalingUrl(location, import.meta.env.DEV)} onclose={closeAdmin} />
  {:catch}
    <LoadFailed />
  {/await}
{/if}

{#if notice}
  <div
    class="floating fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 mx-auto flex max-w-md animate-rise items-center gap-3 px-4 py-3 text-sm"
    role="status"
  >
    <span class="text-info"><Icon name="info" size={18} /></span>
    <span class="min-w-0 flex-1">{notice}</span>
    <button class="icon-btn size-7" aria-label="Dismiss" onclick={() => (notice = "")}>
      <Icon name="x" size={16} />
    </button>
  </div>
{/if}

{#if !locked}
{#if incoming}
  <FileOfferCard
    files={incoming.files}
    refused={incoming.refused}
    from={offerFrom}
    expiresAt={incoming.expiresAt}
    windowMs={incoming.windowMs}
    onaccept={() => answerIncoming(incoming.id, true)}
    ondecline={() => answerIncoming(incoming.id, false)}
  />
{/if}

{#if sendSheet}
  {#await screens.sendSheet() then m}
    <m.default
      files={sendSheet.files}
      selected={sendSheet.peerIds}
      people={view.peers
        .filter((p) => p.id !== view.self?.id)
        .map((p) => ({
          peerId: p.id,
          nick: profiles[p.id]?.nick ?? p.nick,
          avatar: profiles[p.id]?.avatar ?? "",
          online: !!profiles[p.id] && view.channelStates[p.id] === "open",
        }))}
      limit={session.maxSendBytes}
      onsend={sendToPeople}
      oncancel={() => (sendSheet = null)}
    />
  {:catch}
    <LoadFailed />
  {/await}
{/if}

{#if showStatusComposer}
  {#await screens.statusComposer() then m}
    <m.default
      hasExisting={statuses.some((s) => s.authorId === session.profile.id)}
      onpublish={publishStatus}
      onclose={() => (showStatusComposer = false)}
    />
  {:catch}
    <LoadFailed />
  {/await}
{/if}

{#if statusViewer}
  {#await screens.statusViewer() then m}
    <m.default
      statuses={statuses}
      startAuthorId={statusViewer}
      onclose={() => (statusViewer = null)}
    />
  {:catch}
    <LoadFailed />
  {/await}
{/if}

{#if showInvite && view.room}
  {#await screens.invite() then m}
    <m.default
      room={view.room}
      roomName={view.roomState.name}
      origin={location.origin}
      serverUrl={session.serverUrl}
      onclose={() => (showInvite = false)}
    />
  {:catch}
    <LoadFailed />
  {/await}
{/if}

{#if showMove && view.room && moveSecret}
  {#await screens.invite() then m}
    <m.default
      room={view.room}
      roomName={view.roomState.name}
      origin={location.origin}
      serverUrl={session.serverUrl}
      move={{ secret: moveSecret, state: moveSend }}
      onclose={closeMove}
      onclearlocal={() => {
        closeMove();
        askClearAll();
      }}
    />
  {:catch}
    <LoadFailed />
  {/await}
{/if}

{#if moveReceive && view.self}
  <div
    class="floating fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md animate-rise items-start gap-3 px-4 py-3 text-sm"
    role="status"
    aria-live="polite"
    aria-label="Receiving your chats"
  >
    <span class="text-info"><Icon name="devices" size={18} /></span>
    <span class="min-w-0 flex-1">
      {#if moveReceive.phase === "looking"}
        Looking for your other device in this room… Keep its QR code open.
      {:else if moveReceive.phase === "receiving"}
        Receiving your chats… {Math.round(moveReceive.progress * 100)}%
      {:else if moveReceive.phase === "importing"}
        Saving your chats…
      {:else if moveReceive.phase === "done"}
        <span class="font-medium text-good">Your chats are here.</span> {moveReceive.summary} Reloading…
      {:else}
        <span class="text-bad">{moveReceive.error}</span>
      {/if}
    </span>
    {#if moveReceive.phase === "failed" || moveReceive.phase === "looking"}
      <button
        class="icon-btn size-7"
        aria-label="Stop waiting for history"
        onclick={() => {
          session.dismissMoveReceiver();
          sync();
        }}
      >
        <Icon name="x" size={16} />
      </button>
    {/if}
  </div>
{/if}

{#if showGroupCreate}
  {#await screens.groupCreate() then m}
    <m.default
      peers={view.peers}
      selfId={view.self?.id ?? ""}
      {profiles}
      oncreate={createGroup}
      oncancel={() => (showGroupCreate = false)}
    />
  {:catch}
    <LoadFailed />
  {/await}
{/if}

<ConfirmDialog
  open={confirmLock && !locked}
  title="Lock and stop the transfer?"
  body="A file is still being sent or received. Locking stops it, and it has to be sent again."
  confirmLabel="Lock now"
  onconfirm={() => { confirmLock = false; void lockNow(); }}
  oncancel={() => (confirmLock = false)}
/>
<ConfirmDialog
  open={confirm !== null}
  title={confirm?.title ?? ""}
  body={confirm?.body ?? ""}
  confirmLabel={confirm?.label ?? "Confirm"}
  danger={true}
  onconfirm={async () => {
    const action = confirm?.action;
    confirm = null;
    await action?.();
    sync();
  }}
  oncancel={() => (confirm = null)}
/>
{/if}
