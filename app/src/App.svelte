<script lang="ts">
  import { onMount } from "svelte";
  import {
    LanChatSession,
    PROTOCOL_VERSION,
    RECONNECT_WINDOW_MS,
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
  import { profileSaved } from "./lib/profile.ts";
  import { downloadBlob } from "./lib/data-controls.ts";
  import { AiService } from "./lib/ai-service.ts";
  import { moveSecretFromHash, type MoveReceiveState, type MoveSendState } from "./lib/move.ts";
  import JoinCard from "./lib/JoinCard.svelte";
  import ChatList from "./lib/ChatList.svelte";
  import ChatView from "./lib/ChatView.svelte";
  import PeoplePanel from "./lib/PeoplePanel.svelte";
  import SettingsPanel from "./lib/SettingsPanel.svelte";
  import ConfirmDialog from "./lib/ConfirmDialog.svelte";
  import GroupCreate from "./lib/GroupCreate.svelte";
  import StatusStrip from "./lib/StatusStrip.svelte";
  import StatusComposer from "./lib/StatusComposer.svelte";
  import StatusViewer from "./lib/StatusViewer.svelte";
  import Icon, { type IconName } from "./lib/Icon.svelte";
  import Logo from "./lib/Logo.svelte";
  import Avatar from "./lib/Avatar.svelte";
  import FileOfferCard from "./lib/FileOfferCard.svelte";
  import InviteDialog from "./lib/InviteDialog.svelte";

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
    error: { code: string; message: string } | null;
    taken: string;
    storageWarning: string;
    offers: FileRecord[];
    log: string[];
    roomState: RoomControlsState;
    announcement: Announcement | null;
    joinRequests: { id: string; nick: string }[];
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
  let profiles = $state<Record<string, RemotePeer>>({});
  let online = $state(false);
  let typing = $state(false);
  let tab = $state<"chats" | "groups" | "people" | "settings">("chats");
  let copied = $state(false);
  let activeId = $state<string | null>(null);
  let filter = $state("");
  let mobileChat = $state(false);
  let themePref = $state<ThemePref>(loadTheme());
  let notice = $state("");
  let showGroupCreate = $state(false);
  let showInvite = $state(false);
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

  const activeDirect = $derived(conversations.find((c) => c.id === activeId) ?? null);
  const activeGroup = $derived(groups.find((g) => g.id === activeId) ?? null);
  const activeConversation = $derived(
    activeDirect ?? (activeGroup ? groupAsConversation(activeGroup) : null),
  );
  const chatList = $derived(
    [...conversations, ...groups.map(groupAsConversation)].sort(
      (a, b) => b.lastMessageAt - a.lastMessageAt || b.updatedAt - a.updatedAt,
    ),
  );
  const offer = $derived(view.offers[0] ?? null);
  const offerFrom = $derived(
    offer ? (chatList.find((c) => c.id === offer.conversationId)?.nick ?? "") : "",
  );
  const totalUnread = $derived(chatList.reduce((sum, c) => sum + c.unread, 0));
  const peerCount = $derived(Math.max(0, view.peers.length - 1));

  type Tab = "chats" | "groups" | "people" | "settings";
  const NAV: { id: Tab; label: string; icon: IconName; hue: string }[] = [
    { id: "chats", label: "Chats", icon: "chats", hue: "text-hue-blue" },
    { id: "groups", label: "Groups", icon: "groups", hue: "text-hue-violet" },
    { id: "people", label: "People", icon: "people", hue: "text-hue-green" },
    { id: "settings", label: "Settings", icon: "settings", hue: "text-hue-amber" },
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
      avatar: "",
      room: group.room,
      createdAt: group.createdAt,
      updatedAt: group.lastMessageAt,
      lastMessageAt: group.lastMessageAt,
      lastPreview: group.lastPreview,
      unread: group.unread,
      draft: group.draft,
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
      error: session.error,
      taken: session.taken,
      storageWarning: session.storageWarning,
      offers: session.offers,
      log: session.log,
      roomState: session.roomState,
      announcement: session.announcements?.current ?? null,
      joinRequests: session.joinRequests,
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

  function sync(): void {
    const wasInRoom = view.self !== null;
    view = snapshot();
    customStickers = session.stickers;
    moveSecret = session.moveSender?.secret ?? "";
    moveSend = session.moveSender ? { ...session.moveSender.state } : null;
    moveReceive = session.moveReceiver ? { ...session.moveReceiver.state } : null;
    if (wasInRoom && view.self === null) resetRoomUi();
    if (!hasChosenName) hasChosenName = profileSaved();
    profile = session.profile;
    conversations = session.messenger?.listConversations() ?? [];
    groups = session.groupManager?.listGroups() ?? [];
    const nextProfiles: Record<string, RemotePeer> = {};
    for (const peer of session.peers) {
      const remote = session.messenger?.getPeer(peer.id);
      if (remote) nextProfiles[peer.id] = remote;
    }
    profiles = nextProfiles;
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
        online =
          group.state === "active" &&
          (group.hostId === session.profile.id || session.isProfileOnline(group.hostId));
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
  }

  async function refreshFiles(conversationId: string): Promise<void> {
    const token = ++fileRefresh;
    const list = await session.listFiles(conversationId);
    if (token === fileRefresh && activeId === conversationId) files = list;
  }

  onMount(() => {
    applyTheme(themePref);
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
      .then(sync)
      .catch((error) => {
        notice = `Local storage unavailable: ${error instanceof Error ? error.message : String(error)}`;
        sync();
      });
    const media = typeof matchMedia !== "undefined" ? matchMedia("(prefers-color-scheme: dark)") : null;
    const onChange = () => applyTheme(themePref);
    media?.addEventListener?.("change", onChange);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void session.statusManager?.cleanupExpired().then(sync);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      media?.removeEventListener?.("change", onChange);
      document.removeEventListener("visibilitychange", onVisible);
    };
  });

  /** Reload so every chat and manager starts from the merged history. */
  function reloadSoon(): void {
    setTimeout(() => {
      void session.leave().finally(() => location.reload());
    }, 2_500);
  }

  async function importFile(file: File): Promise<void> {
    if (importing) return;
    importing = true;
    try {
      const { summary, takesOver } = await session.importHistory(await file.text());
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

  async function join(url: string, room: string, nick: string, passcode?: string, admit?: string): Promise<void> {
    try {
      await session.join(url, room, nick, passcode, admit);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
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
    const hosting = groups.some((g) => g.hostId === session.profile.id && g.state === "active");
    confirm = {
      title: `Leave room ${view.room}?`,
      body: hosting
        ? "Groups you host will end for everyone. Your chat history stays in this browser."
        : "You can rejoin with the same code. Your chat history stays in this browser.",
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

  function selectTab(item: Tab): void {
    tab = item;
    if (item !== "chats") mobileChat = false;
  }

  async function leave(): Promise<void> {
    await session.leave();
    sync();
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

  async function send(text: string, link?: LinkCard): Promise<void> {
    if (!activeId) return;
    const options = link ? { link } : {};
    try {
      if (activeId.startsWith("grp:")) await session.groupManager?.sendText(activeId, text, options);
      else await session.messenger?.sendText(activeId, text, options);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
    }
    sync();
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

  function flushDraft(): void {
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
    void saving?.then(sync);
  }

  function saveDraft(text: string): void {
    const id = activeId;
    if (!id) return;
    pendingDraft = { id, text };
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(flushDraft, 300);
  }

  async function attach(file: File): Promise<void> {
    if (!activeId) return;
    try {
      await session.sendFile(activeId, file, file);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
    }
    sync();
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
    if (!record?.blob) {
      notice = "File bytes are no longer stored locally.";
      return;
    }
    downloadBlob(record.name, record.blob);
  }

  function askClearConversation(): void {
    if (!activeConversation) return;
    const id = activeConversation.id;
    confirm = {
      title: `Clear conversation with ${activeConversation.nick}?`,
      body: "Removes local messages, drafts and file copies for this chat. Profile and theme are kept. Other people keep their copies.",
      label: "Clear chat",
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
      body: "Removes every conversation, message, draft and stored file from this browser. Profile and theme are kept. Other people keep their copies.",
      label: "Clear everything",
      action: async () => {
        await session.controls?.clearAll();
        activeId = null;
        mobileChat = false;
      },
    };
  }

  async function exportAll(): Promise<void> {
    const json = await session.exportJSON({ type: "all" });
    session.downloadExport(`lanchat-export-${new Date().toISOString().slice(0, 10)}.json`, json);
  }

  async function exportConversation(): Promise<void> {
    if (!activeConversation) return;
    const json = await session.exportJSON({ type: "chat", conversationId: activeConversation.id });
    const safeName = activeConversation.nick.replace(/[^a-z0-9_-]+/gi, "_").slice(0, 32) || "chat";
    session.downloadExport(
      `lanchat-${safeName}-${new Date().toISOString().slice(0, 10)}.json`,
      json,
    );
  }

  function setTheme(pref: ThemePref): void {
    themePref = pref;
    saveTheme(pref);
    applyTheme(pref);
  }

  const stateLabel: Record<SignalingState, string> = {
    idle: "Not connected",
    connecting: "Connecting",
    online: "Connected",
    reconnecting: "Reconnecting",
    dead: "Disconnected",
  };
  const stateDot: Record<SignalingState, string> = {
    idle: "bg-ink-faint",
    connecting: "bg-hue-amber animate-pulse",
    online: "bg-hue-green",
    reconnecting: "bg-hue-amber animate-pulse",
    dead: "bg-hue-rose",
  };
</script>

{#snippet roomPill(compact: boolean)}
  <button
    class="group flex min-w-0 items-center gap-2 rounded-full border border-line bg-surface-1 py-1 pr-1.5 pl-3 text-xs transition hover:border-line-strong"
    onclick={copyRoom}
    title="Copy room code"
    aria-label={`Room ${view.room}, ${stateLabel[view.phase]}. Copy room code`}
  >
    <span class="size-2 shrink-0 rounded-full {stateDot[view.phase]}"></span>
    {#if !compact}<span class="text-ink-dim">{stateLabel[view.phase]}</span>{/if}
    <span class="font-mono font-semibold tracking-[0.18em]">{view.room}</span>
    <span class="chip size-6 rounded-full! {copied ? 'text-hue-green' : 'text-hue-blue'}">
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

<div class="flex h-dvh bg-surface-0 text-ink">
  {#if !view.self}
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <JoinCard
        phase={view.phase}
        stateDetail={view.stateDetail ?? ""}
        error={view.error}
        taken={view.taken}
        initialNick={hasChosenName || view.phase !== "idle" ? profile.nick : ""}
        profileId={profile.id}
        storageWarning={view.storageWarning}
        moveNotice={moveReceive
          ? moveReceive.phase === "failed"
            ? moveReceive.error
            : "Join the room to receive your chats from your other device. Any name will do: your own comes with the history."
          : ""}
        {themePref}
        ontheme={setTheme}
        onjoin={join}
      />
    </div>
  {:else}
    <!-- Desktop sidebar -->
    <aside class="hidden w-64 shrink-0 flex-col border-r border-line bg-surface-1 md:flex">
      <div class="flex items-center gap-3 px-5 pt-5 pb-6">
        <Logo px={36} />
        <div class="min-w-0">
          <div class="font-semibold tracking-tight">LAN Chat</div>
          <div class="text-xs text-ink-dim">Private · on your network</div>
        </div>
      </div>
      <nav class="flex flex-col gap-1 px-3" aria-label="Main">
        {#each NAV as item (item.id)}
          <button
            class="flex items-center gap-3 rounded-xl px-2.5 py-2 text-sm transition {tab === item.id
              ? 'bg-surface-3 font-semibold text-ink'
              : 'text-ink-dim hover:bg-surface-2 hover:text-ink'}"
            aria-current={tab === item.id ? "page" : undefined}
            onclick={() => selectTab(item.id)}
          >
            <span class="chip size-8 {item.hue}"><Icon name={item.icon} size={18} /></span>
            <span class="flex-1 text-left">{item.label}</span>
            {#if item.id === "chats" && totalUnread > 0}
              <span class="grid min-w-5 place-items-center rounded-full bg-solid-blue px-1.5 text-[11px] font-semibold text-white">
                {totalUnread}
              </span>
            {/if}
          </button>
        {/each}
      </nav>
      <div class="mt-auto space-y-3 p-3">
        <div class="rounded-2xl border border-line bg-surface-0 p-3">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">Room</span>
            <span class="flex items-center gap-1.5 text-[11px] text-ink-dim">
              <span class="size-1.5 rounded-full {stateDot[view.phase]}"></span>{stateLabel[view.phase]}
            </span>
          </div>
          <button
            class="mt-1.5 flex w-full items-center justify-between rounded-lg text-left"
            onclick={copyRoom}
            title="Copy room code"
            aria-label={`Copy room code ${view.room}`}
          >
            <span class="flex items-center gap-1.5">
              <span class="font-mono text-lg font-semibold tracking-[0.22em]">{view.room}</span>
              {#if view.roomState.locked || view.roomState.passcode}
                <span
                  class={view.roomState.locked ? "text-hue-rose" : "text-hue-amber"}
                  title={view.roomState.locked ? "Room locked" : "Passcode needed to join"}
                  aria-label={view.roomState.locked ? "Room locked" : "Passcode needed to join"}
                  role="img"
                >
                  <Icon name="lock" size={14} />
                </span>
              {/if}
            </span>
            <span class="chip size-7 {copied ? 'text-hue-green' : 'text-hue-blue'}">
              <Icon name={copied ? "check" : "copy"} size={15} />
            </span>
          </button>
          <p class="mt-1 text-xs text-ink-dim">
            {peerCount === 0 ? "Only you so far" : `${peerCount} ${peerCount === 1 ? "other person" : "other people"} here`}
          </p>
          <button
            class="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold transition hover:bg-surface-3"
            onclick={() => (showInvite = true)}
          >
            <span class="text-hue-cyan"><Icon name="qr" size={14} /></span> Invite with QR code
          </button>
        </div>
        <div class="flex items-center gap-3 rounded-2xl px-1.5 py-1">
          <Avatar avatar={profile.avatar} nick={profile.nick} seed={profile.id} px={36} />
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm font-semibold">{profile.nick}</div>
            <div class="text-xs text-ink-dim">You</div>
          </div>
          <button
            class="chip size-9 text-hue-rose transition hover:brightness-125"
            onclick={askLeave}
            title="Leave room"
            aria-label="Leave room"
          >
            <Icon name="logout" size={18} />
          </button>
        </div>
      </div>
    </aside>

    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <!-- Mobile header (the open chat brings its own) -->
      {#if !(tab === "chats" && mobileChat)}
        <header class="flex items-center gap-2.5 border-b border-line px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 md:hidden">
          <Logo px={30} />
          <span class="min-w-0 flex-1 truncate font-semibold tracking-tight whitespace-nowrap">LAN Chat</span>
          {@render roomPill(true)}
          <button class="chip size-9 text-hue-cyan" onclick={() => (showInvite = true)} aria-label="Invite with QR code" title="Invite with QR code">
            <Icon name="qr" size={18} />
          </button>
          <button class="chip size-9 text-hue-rose" onclick={askLeave} aria-label="Leave room" title="Leave room">
            <Icon name="logout" size={18} />
          </button>
        </header>
      {/if}

      {#if view.phase === "reconnecting" || view.phase === "dead"}
        <div
          class="mx-3 mt-3 flex animate-rise items-center gap-3 rounded-2xl border px-4 py-2.5 text-sm md:mx-6 {view.phase === 'dead'
            ? 'border-hue-rose/30 bg-hue-rose/10'
            : 'border-hue-amber/30 bg-hue-amber/10'}"
          role="status"
        >
          <span class={view.phase === "dead" ? "text-hue-rose" : "text-hue-amber"}>
            <Icon name={view.phase === "dead" ? "alert" : "retry"} size={18} class={view.phase === "reconnecting" ? "animate-spin [animation-duration:1.6s]" : ""} />
          </span>
          <span class="min-w-0 flex-1">
            {#if view.taken}
              This room was opened in another tab or on another device.
            {:else if view.phase === "dead"}
              Lost connection to the room server.
            {:else}
              Reconnecting to the room…
            {/if}
          </span>
          {#if view.phase === "dead"}
            <button
              class="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink"
              onclick={retryConnection}
            >
              <Icon name="retry" size={14} /> {view.taken ? "Use here" : "Retry"}
            </button>
          {/if}
        </div>
      {/if}

      {#if view.announcement && dismissedAnnouncement !== view.announcement.postedAt}
        <div
          class="mx-3 mt-3 flex animate-rise items-start gap-3 rounded-2xl border border-hue-blue/30 bg-hue-blue/10 px-4 py-2.5 text-sm md:mx-6"
          role="status"
          aria-label="Room announcement"
        >
          <span class="mt-0.5 text-hue-blue"><Icon name="megaphone" size={18} /></span>
          <span class="max-h-24 min-w-0 flex-1 overflow-y-auto break-words whitespace-pre-wrap">{view.announcement.text}</span>
          <button
            class="grid size-7 shrink-0 place-items-center rounded-lg text-ink-dim transition hover:bg-surface-2 hover:text-ink"
            aria-label="Hide announcement"
            onclick={() => (dismissedAnnouncement = view.announcement?.postedAt ?? null)}
          >
            <Icon name="x" size={15} />
          </button>
        </div>
      {/if}

      {#each view.joinRequests as request (request.id)}
        <div
          class="mx-3 mt-3 flex animate-rise items-center gap-3 rounded-2xl border border-hue-violet/30 bg-hue-violet/10 px-4 py-2.5 text-sm md:mx-6"
          role="status"
          aria-label="Join request"
        >
          <span class="text-hue-violet"><Icon name="people" size={18} /></span>
          <span class="min-w-0 flex-1">
            <span class="font-semibold break-words">{request.nick}</span> wants to join this room.
            <span class="block text-xs text-ink-dim">Anyone in the room can answer.</span>
          </span>
          <button
            class="shrink-0 rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold transition hover:bg-surface-3 disabled:opacity-40"
            disabled={answering.includes(request.id)}
            onclick={() => answerRequest(request.id, false)}
          >
            Decline
          </button>
          <button
            class="shrink-0 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-40"
            disabled={answering.includes(request.id)}
            onclick={() => answerRequest(request.id, true)}
          >
            Let in
          </button>
        </div>
      {/each}

      {#if view.storageWarning}
        <p class="mx-3 mt-3 flex items-center gap-2 rounded-2xl border border-hue-amber/30 bg-hue-amber/10 px-4 py-2.5 text-sm md:mx-6" role="alert">
          <span class="text-hue-amber"><Icon name="database" size={18} /></span>
          {view.storageWarning}
        </p>
      {/if}

      <main class="min-h-0 flex-1 {tab === 'chats' ? '' : 'overflow-y-auto'}">
        {#if tab === "chats"}
          <div class="grid h-full min-h-0 min-w-0 md:grid-cols-[340px_1fr]">
            <div class="min-h-0 min-w-0 border-r border-line {mobileChat ? 'hidden md:flex' : 'flex'} flex-col">
              <StatusStrip
                {statuses}
                selfId={session.profile.id}
                selfAvatar={profile.avatar}
                selfNick={profile.nick}
                onview={(authorId) => (statusViewer = authorId)}
                onadd={() => (showStatusComposer = true)}
              />
              <ChatList
                conversations={chatList}
                {activeId}
                {filter}
                onfilter={(value) => (filter = value)}
                onselect={openConversation}
                onempty={() => selectTab("people")}
              />
            </div>
            <div class="min-h-0 min-w-0 {mobileChat ? 'flex' : 'hidden md:flex'} flex-col">
              {#if activeConversation}
                <ChatView
                  {ai}
                  onaisettings={() => (tab = "settings")}
                  conversation={activeConversation}
                  {messages}
                  {files}
                  group={activeGroup}
                  selfProfileId={session.profile.id}
                  selfId={view.self.id}
                  {online}
                  {typing}
                  attachDisabled={(session.files?.activeOutgoingId !== null && session.files?.activeOutgoingId !== undefined) ||
                    (session.groupFiles?.activeOutgoingId !== null && session.groupFiles?.activeOutgoingId !== undefined)}
                  onback={() => (mobileChat = false)}
                  onsend={send}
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
                  onclear={askClearConversation}
                  onexport={exportConversation}
                  stickers={customStickers}
                  onsticker={sendSticker}
                  onaddsticker={addSticker}
                  ondeletesticker={deleteSticker}
                  ontimer={setTimer}
                />
              {:else}
                <div class="grid flex-1 place-items-center p-8 text-center">
                  <div class="max-w-xs animate-fade">
                    <span class="chip mx-auto size-16 rounded-3xl! text-hue-blue"><Icon name="chats" size={30} /></span>
                    <h2 class="mt-4 text-lg font-semibold tracking-tight">Pick a conversation</h2>
                    <p class="mt-1 text-sm text-ink-dim">
                      Messages go straight from device to device. Nothing is stored on the server.
                    </p>
                    <button
                      class="mt-5 inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-accent-ink transition hover:opacity-90"
                      onclick={() => selectTab("people")}
                    >
                      <Icon name="people" size={16} /> People in {view.room}
                    </button>
                  </div>
                </div>
              {/if}
            </div>
          </div>
        {:else if tab === "groups"}
          <div class="mx-auto w-full max-w-2xl px-4 py-5 md:px-8 md:py-8">
            <div class="flex items-start justify-between gap-4">
              {@render pageHeader("Groups", "Small groups of 3–5, hosted by whoever creates them.")}
              <button
                class="flex shrink-0 items-center gap-1.5 rounded-xl bg-solid-violet px-3.5 py-2 text-sm font-semibold text-white transition hover:brightness-110"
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
        {:else if tab === "people"}
          <div class="mx-auto w-full max-w-2xl px-4 py-5 md:px-8 md:py-8">
            <PeoplePanel
              peers={view.peers}
              selfId={view.self.id}
              room={view.room}
              channelStates={view.channelStates}
              {profiles}
              {copied}
              oncopy={copyRoom}
              oninvite={() => (showInvite = true)}
              onmessage={openPeer}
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
            />
          </div>
        {:else}
          <div class="mx-auto w-full max-w-2xl px-4 py-5 md:px-8 md:py-8">
            <SettingsPanel
              {profile}
              {themePref}
              storageWarning={view.storageWarning}
              {ai}
              onsave={(patch) => session.updateProfile(patch)}
              ontheme={setTheme}
              onexport={exportAll}
              onclear={askClearAll}
              onimport={importFile}
              onmove={openMove}
            />
          </div>
        {/if}
      </main>

      <!-- Mobile tab bar -->
      {#if !(tab === "chats" && mobileChat)}
        <nav
          class="grid grid-cols-4 border-t border-line bg-surface-1/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
          aria-label="Main"
        >
          {#each NAV as item (item.id)}
            <button
              class="relative flex flex-col items-center gap-1 py-2 text-[11px] {tab === item.id ? 'font-semibold text-ink' : 'text-ink-dim'}"
              aria-current={tab === item.id ? "page" : undefined}
              onclick={() => selectTab(item.id)}
            >
              <span class="grid h-7 w-12 place-items-center rounded-full transition {tab === item.id ? `chip ${item.hue}` : item.hue}">
                <Icon name={item.icon} size={19} />
              </span>
              {item.label}
              {#if item.id === "chats" && totalUnread > 0}
                <span class="absolute top-1 left-[calc(50%+6px)] grid min-w-4 place-items-center rounded-full bg-solid-blue px-1 text-[10px] font-semibold text-white">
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

{#if notice}
  <div
    class="fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 mx-auto flex max-w-md animate-rise items-center gap-3 rounded-2xl border border-line-strong bg-surface-1 px-4 py-3 text-sm shadow-2xl shadow-black/30"
    role="status"
  >
    <span class="text-hue-blue"><Icon name="info" size={18} /></span>
    <span class="min-w-0 flex-1">{notice}</span>
    <button class="rounded-lg p-1 text-ink-dim hover:bg-surface-2 hover:text-ink" aria-label="Dismiss" onclick={() => (notice = "")}>
      <Icon name="x" size={16} />
    </button>
  </div>
{/if}

{#if offer}
  <FileOfferCard {offer} from={offerFrom} onaccept={acceptFile} ondecline={declineFile} />
{/if}

{#if showStatusComposer}
  <StatusComposer
    hasExisting={statuses.some((s) => s.authorId === session.profile.id)}
    onpublish={publishStatus}
    onclose={() => (showStatusComposer = false)}
  />
{/if}

{#if statusViewer}
  <StatusViewer
    statuses={statuses}
    startAuthorId={statusViewer}
    onclose={() => (statusViewer = null)}
  />
{/if}

{#if showInvite && view.room}
  <InviteDialog
    room={view.room}
    origin={location.origin}
    serverUrl={session.serverUrl}
    onclose={() => (showInvite = false)}
  />
{/if}

{#if showMove && view.room && moveSecret}
  <InviteDialog
    room={view.room}
    origin={location.origin}
    serverUrl={session.serverUrl}
    move={{ secret: moveSecret, state: moveSend }}
    onclose={closeMove}
    onclearlocal={() => {
      closeMove();
      askClearAll();
    }}
  />
{/if}

{#if moveReceive && view.self}
  <div
    class="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md animate-rise items-start gap-3 rounded-2xl border border-line-strong bg-surface-1 px-4 py-3 text-sm shadow-2xl shadow-black/30"
    role="status"
    aria-live="polite"
    aria-label="Receiving your chats"
  >
    <span class="text-hue-violet"><Icon name="devices" size={18} /></span>
    <span class="min-w-0 flex-1">
      {#if moveReceive.phase === "looking"}
        Looking for your other device in this room… Keep its QR code open.
      {:else if moveReceive.phase === "receiving"}
        Receiving your chats… {Math.round(moveReceive.progress * 100)}%
      {:else if moveReceive.phase === "importing"}
        Saving your chats…
      {:else if moveReceive.phase === "done"}
        <span class="font-medium text-hue-green">Your chats are here.</span> {moveReceive.summary} Reloading…
      {:else}
        <span class="text-hue-rose">{moveReceive.error}</span>
      {/if}
    </span>
    {#if moveReceive.phase === "failed" || moveReceive.phase === "looking"}
      <button
        class="rounded-lg p-1 text-ink-dim hover:bg-surface-2 hover:text-ink"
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
  <GroupCreate
    peers={view.peers}
    selfId={view.self?.id ?? ""}
    {profiles}
    oncreate={createGroup}
    oncancel={() => (showGroupCreate = false)}
  />
{/if}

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
