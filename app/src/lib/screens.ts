// Screens the first view does not need. Each is its own chunk, fetched when
// first opened, and warmed in the background once the app is idle so that it
// opens at once later, even if the server has gone away by then.
export const screens = {
  chat: () => import("./ChatView.svelte"),
  people: () => import("./PeoplePanel.svelte"),
  settings: () => import("./SettingsPanel.svelte"),
  invite: () => import("./InviteDialog.svelte"),
  groupCreate: () => import("./GroupCreate.svelte"),
  statusComposer: () => import("./StatusComposer.svelte"),
  statusViewer: () => import("./StatusViewer.svelte"),
  emojiPicker: () => import("./EmojiPicker.svelte"),
  sendSheet: () => import("./SendSheet.svelte"),
  files: () => import("./FilesPanel.svelte"),
  notes: () => import("./NotesPanel.svelte"),
  fileViewer: () => import("./FileViewer.svelte"),
  improveDraft: () => import("./ImproveDraft.svelte"),
  devTools: () => import("./DevTools.svelte"),
  explain: () => import("./ExplainPanel.svelte"),
  admin: () => import("./AdminDialog.svelte"),
};

export function preloadScreens(): void {
  const warm = () => {
    // A failed warm-up is silent: opening the screen reports it.
    for (const load of Object.values(screens)) load().catch(() => {});
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(warm, { timeout: 3000 });
  else setTimeout(warm, 1000);
}
