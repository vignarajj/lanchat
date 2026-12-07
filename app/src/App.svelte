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
  } from "./lib/session.ts";
  import { loadTheme, saveTheme, applyTheme, type ThemePref } from "./lib/theme.ts";
  import { downloadBlob } from "./lib/data-controls.ts";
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
  };

  let view = $state<View>(snapshot());
  let profile = $state(session.profile);
  let conversations = $state<Conversation[]>([]);
  let groups = $state<GroupRecord[]>([]);
  let statuses = $state<StatusRecord[]>([]);
  let messages = $state<MessageRecord[]>([]);
  let files = $state<FileRecord[]>([]);
  let profiles = $state<Record<string, RemotePeer>>({});
  let online = $state(false);
  let typing = $state(false);
  let tab = $state<"chats" | "groups" | "people" | "settings">("chats");
  let activeId = $state<string | null>(null);
  let filter = $state("");
  let mobileChat = $state(false);
  let themePref = $state<ThemePref>(loadTheme());
  let notice = $state("");
  let showGroupCreate = $state(false);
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

  function groupAsConversation(group: GroupRecord): Conversation {
    return {
      id: group.id,
      peerId: group.hostId,
      nick: group.name,
      avatar: "👥",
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
    };
  }

  function sync(): void {
    view = snapshot();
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
    void session
      .init()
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

  async function join(url: string, room: string, nick: string): Promise<void> {
    try {
      await session.join(url, room, nick);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
    }
    sync();
  }

  async function leave(): Promise<void> {
    await session.leave();
    activeId = null;
    mobileChat = false;
    tab = "chats";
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

  async function send(text: string): Promise<void> {
    if (!activeId) return;
    try {
      if (activeId.startsWith("grp:")) await session.groupManager?.sendText(activeId, text);
      else await session.messenger?.sendText(activeId, text);
    } catch (error) {
      notice = error instanceof Error ? error.message : String(error);
    }
    sync();
  }

  async function retry(messageId: string): Promise<void> {
    if (activeId?.startsWith("grp:")) await session.groupManager?.retry(messageId);
    else await session.messenger?.retry(messageId);
    sync();
  }

  function saveDraft(text: string): void {
    const id = activeId;
    if (!id) return;
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      if (id.startsWith("grp:")) void session.groupManager?.setDraft(id, text);
      else void session.messenger?.setDraft(id, text);
    }, 300);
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
    idle: "not connected",
    connecting: "connecting",
    online: "online",
    reconnecting: "reconnecting…",
    dead: "room lost",
  };
</script>

<div class="mx-auto flex h-dvh max-w-6xl flex-col">
  <header class="flex items-center gap-3 border-b border-line px-4 py-3">
    <div class="grid size-9 place-items-center rounded-xl bg-accent font-bold text-accent-ink">L</div>
    <div class="min-w-0 flex-1">
      <div class="font-semibold">LAN Chat</div>
      <div class="truncate text-xs text-ink-dim">
        protocol v{PROTOCOL_VERSION} · reconnect window {RECONNECT_WINDOW_MS / 1000}s
      </div>
    </div>
    {#if view.self}
      <span class="hidden rounded-full bg-surface-2 px-3 py-1 text-xs sm:inline">
        <span class={view.phase === "online" ? "text-good" : view.phase === "dead" ? "text-bad" : "text-warn"}>
          {stateLabel[view.phase]}
        </span>
        · {view.self.nick}@{view.room}
      </span>
      <button class="rounded-lg bg-surface-2 px-3 py-1.5 text-sm hover:bg-line" onclick={leave}>Leave</button>
    {/if}
  </header>

  {#if !view.self}
    <div class="flex flex-1 items-start justify-center overflow-y-auto">
      <div class="w-full max-w-lg">
        <JoinCard
          phase={view.phase}
          stateDetail={view.stateDetail ?? ""}
          error={view.error}
          taken={view.taken}
          initialNick={profile.nick}
          onjoin={join}
        />
        {#if view.storageWarning}
          <p class="mx-4 rounded-xl bg-surface-2 px-4 py-3 text-sm text-warn">{view.storageWarning}</p>
        {/if}
      </div>
    </div>
  {:else}
    <nav class="flex gap-1 border-b border-line px-3 py-2" aria-label="Main">
      {#each ["chats", "groups", "people", "settings"] as item}
        <button
          class="rounded-lg px-4 py-1.5 text-sm capitalize {tab === item ? 'bg-accent font-semibold text-accent-ink' : 'text-ink-dim hover:bg-surface-2'}"
          onclick={() => { tab = item as typeof tab; if (item !== "chats") mobileChat = false; }}
        >
          {item}
        </button>
      {/each}
    </nav>

    {#if view.storageWarning}
      <p class="mx-3 mt-2 rounded-xl bg-surface-2 px-4 py-2 text-sm text-warn" role="alert">{view.storageWarning}</p>
    {/if}
    {#if notice}
      <div class="mx-3 mt-2 flex items-center gap-2 rounded-xl bg-surface-2 px-4 py-2 text-sm">
        <span class="flex-1">{notice}</span>
        <button class="text-ink-dim" aria-label="Dismiss" onclick={() => (notice = "")}>✕</button>
      </div>
    {/if}

    <main class="min-h-0 flex-1">
      {#if tab === "chats"}
        <div class="grid h-full min-h-0 min-w-0 md:grid-cols-[320px_1fr]">
          <div class="min-h-0 min-w-0 border-r border-line {mobileChat ? 'hidden md:flex' : 'flex'} flex-col">
            <StatusStrip
              {statuses}
              selfId={session.profile.id}
              onview={(authorId) => (statusViewer = authorId)}
              onadd={() => (showStatusComposer = true)}
            />
            <ChatList
              conversations={chatList}
              {activeId}
              {filter}
              onfilter={(value) => (filter = value)}
              onselect={openConversation}
              onpeople={() => (tab = "people")}
            />
          </div>
          <div class="min-h-0 min-w-0 {mobileChat ? 'flex' : 'hidden md:flex'} flex-col">
            {#if activeConversation}
              <ChatView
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
                onretry={retry}
                ontyping={() => {
                  if (!activeId) return;
                  if (activeId.startsWith("grp:")) session.groupManager?.notifyTyping(activeId);
                  else session.messenger?.notifyTyping(activeId);
                }}
                ondraft={saveDraft}
                onattach={attach}
                onaccept={acceptFile}
                ondecline={declineFile}
                oncancel={cancelFile}
                onretryfile={retryFile}
                ondownload={downloadFile}
                onclear={askClearConversation}
                onexport={exportConversation}
              />
            {:else}
              <div class="grid flex-1 place-items-center p-8 text-center text-sm text-ink-dim">
                <div>
                  <p>Select a conversation, or start one from People.</p>
                  <button class="mt-3 rounded-lg bg-accent px-4 py-2 font-semibold text-accent-ink" onclick={() => (tab = "people")}>
                    People in room {view.room}
                  </button>
                </div>
              </div>
            {/if}
          </div>
        </div>
      {:else if tab === "groups"}
        <div class="mx-auto max-w-2xl">
          <div class="flex items-center justify-between px-4 pt-4">
            <h2 class="text-sm font-semibold text-ink-dim">Your groups</h2>
            <button
              class="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink"
              onclick={() => (showGroupCreate = true)}
            >
              New group
            </button>
          </div>
          <ChatList
            conversations={groups.map(groupAsConversation)}
            {activeId}
            {filter}
            onfilter={(value) => (filter = value)}
            onselect={openConversation}
            onpeople={() => (tab = "people")}
          />
        </div>
      {:else if tab === "people"}
        <PeoplePanel
          peers={view.peers}
          selfId={view.self.id}
          channelStates={view.channelStates}
          {profiles}
          onmessage={openPeer}
          onnewgroup={() => (showGroupCreate = true)}
        />
      {:else}
        <SettingsPanel
          {profile}
          {themePref}
          storageWarning={view.storageWarning}
          onsave={(patch) => session.updateProfile(patch)}
          ontheme={setTheme}
          onexport={exportAll}
          onclear={askClearAll}
        />
      {/if}
    </main>
  {/if}
</div>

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
  open={offer !== null}
  title="Incoming file"
  body={offer
    ? `${offer.name} · ${(offer.size / 1024).toFixed(1)} KiB · ${offer.type}. Accept to receive; closing declines.`
    : ""}
  confirmLabel="Accept"
  onconfirm={() => offer && acceptFile(offer.id)}
  oncancel={() => offer && declineFile(offer.id)}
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