<script lang="ts">
  // The message box: write with formatting, as it will look. The browser does
  // the editing; what is sent is cleaned by rich.ts before anyone sees it.
  import Icon, { type IconName } from "./Icon.svelte";
  import { caretIn } from "./caret.ts";
  import { openFence } from "./code.ts";
  import { isLongPaste } from "./long-paste.ts";
  import { isFormatted, plainText } from "./rich.ts";
  import { carriesFiles, filesFrom } from "./send-files.ts";

  let { toolbar, disabled, placeholder, initialText, initialHtml, onchange, onsubmit, onescape, onpointerdown, onlongpaste }: {
    toolbar: boolean;
    disabled: boolean;
    placeholder: string;
    initialText: string;
    initialHtml: string | null;
    /** The words, and the formatting when there is any. */
    onchange: (text: string, html: string | null) => void;
    onsubmit: () => void;
    onescape: () => void;
    onpointerdown: (event: PointerEvent) => void;
    /** A paste or drop too long to go straight into the box. */
    onlongpaste: (text: string) => void;
  } = $props();

  let editor = $state<HTMLDivElement | null>(null);
  let active = $state<Record<string, boolean>>({});
  let linking = $state(false);
  let address = $state("");
  /** Where the cursor was last, for what is typed from outside the box. */
  let caret: Range | null = null;

  /** Focus the box with the cursor where it was left, not at the start. */
  export function focus(): void {
    if (!editor || document.activeElement === editor) return;
    const at = caretIn(editor, caret);
    editor.focus({ preventScroll: true });
    select(at);
    caret = at;
  }

  export function setContent(text: string, html: string | null = null): void {
    if (!editor) return;
    // Only ever our own editor's markup, kept in memory.
    if (html !== null) editor.innerHTML = html;
    else editor.textContent = text;
    caret = null;
    linking = false;
    active = {};
    refresh();
  }

  /** Put a quote and the draft in the box, with the cursor after what was typed. */
  export function setReply(html: string): void {
    setContent("", html);
    if (!editor) return;
    const range = editor.ownerDocument.createRange();
    const line = editor.lastElementChild;
    range.selectNodeContents(line?.tagName === "DIV" ? line : editor);
    // An empty line holds only its <br>; the cursor goes before it.
    range.collapse(line?.textContent === "");
    caret = range;
    editor.focus({ preventScroll: true });
    select(range);
  }

  /** Type something where the cursor was, without taking focus. */
  export function insertText(value: string): void {
    if (!editor) return;
    const range = caretIn(editor, caret);
    range.deleteContents();
    const node = document.createTextNode(value);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    caret = range;
    if (document.activeElement === editor) select(range);
    changed();
  }

  function select(range: Range): void {
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  function changed(): void {
    if (!editor) return;
    // Deleting everything can leave an empty line behind, which would hide the placeholder.
    if (editor.textContent === "" && !editor.querySelector("ul, ol, blockquote, pre, h3, [data-align]")) editor.innerHTML = "";
    const text = plainText(editor);
    onchange(text, isFormatted(editor) && text.trim() !== "" ? editor.innerHTML : null);
  }

  /** The nearest element of these kinds around the cursor, inside the box. */
  function around(selector: string): HTMLElement | null {
    const node = getSelection()?.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement;
    const found = element?.closest<HTMLElement>(selector);
    return found && editor && found !== editor && editor.contains(found) ? found : null;
  }

  function refresh(): void {
    const selection = getSelection();
    // Only while typing here: a box without focus can still hold a stale selection.
    if (!editor || document.activeElement !== editor || !selection?.rangeCount || !editor.contains(selection.anchorNode)) return;
    caret = selection.getRangeAt(0).cloneRange();
    if (!toolbar) return;
    const align = around("[data-align]")?.dataset.align ?? "left";
    active = {
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      underline: document.queryCommandState("underline"),
      strikeThrough: document.queryCommandState("strikeThrough"),
      insertUnorderedList: document.queryCommandState("insertUnorderedList"),
      insertOrderedList: document.queryCommandState("insertOrderedList"),
      h3: !!around("h3"),
      blockquote: !!around("blockquote"),
      pre: !!around("pre"),
      left: align === "left",
      center: align === "center",
      right: align === "right",
      link: !!around("a"),
    };
  }

  // The browser raises an input event for each paragraph a long insertion makes. Reading the whole box
  // for each one is quadratic, so input events are folded into one read once the insertion is done.
  let editing = false;
  let readTimer: ReturnType<typeof setTimeout> | undefined;
  function readNow(): void {
    clearTimeout(readTimer);
    readTimer = undefined;
    refresh();
    changed();
  }
  // A click or a storage acknowledgement can arrive before the deferred input read.
  export function flushInput(): void {
    if (readTimer !== undefined) readNow();
  }
  function inputEvent(): void {
    if (editing || readTimer !== undefined) return;
    readTimer = setTimeout(readNow, 0);
  }

  function run(command: string, value?: string): void {
    if (!editor || disabled) return;
    focus();
    editing = true;
    try {
      document.execCommand("styleWithCSS", false, "false");
      document.execCommand("defaultParagraphSeparator", false, "div");
      document.execCommand(command, false, value);
    } finally {
      editing = false;
    }
    refresh();
    changed();
  }

  const block = (tag: "h3" | "blockquote" | "pre") => run("formatBlock", around(tag) ? "div" : tag);

  function align(to: "left" | "center" | "right"): void {
    if (!editor) return;
    focus();
    // A line that is bare text, or not there yet, needs an element to carry the alignment.
    if (editor.childNodes.length === 0) {
      editor.innerHTML = "<div><br></div>";
      const start = document.createRange();
      start.setStart(editor.firstChild!, 0);
      select(start);
    } else if (!around("div, p, h3, li, blockquote, pre")) document.execCommand("formatBlock", false, "div");
    const selection = getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    for (const line of editor.children) {
      if (!range.intersectsNode(line)) continue;
      if (to === "left") line.removeAttribute("data-align");
      else line.setAttribute("data-align", to);
    }
    refresh();
    changed();
  }

  function startLink(): void {
    if (around("a")) return run("unlink");
    refresh();
    address = "";
    linking = true;
  }

  function addLink(event: SubmitEvent): void {
    event.preventDefault();
    const typed = address.trim();
    if (!typed || !editor) return;
    const href = /^(https?:|mailto:)/i.test(typed) ? typed : `https://${typed}`;
    linking = false;
    focus();
    select(caretIn(editor, caret));
    // With nothing selected the address itself is the link's text.
    if (getSelection()?.isCollapsed) {
      const link = document.createElement("a");
      link.href = href;
      link.textContent = href;
      run("insertHTML", link.outerHTML);
    } else run("createLink", href);
  }

  type Tool = { key: string; icon: IconName; label: string; run: () => void };
  const groups: Tool[][] = [
    [
      { key: "bold", icon: "bold", label: "Bold", run: () => run("bold") },
      { key: "italic", icon: "italic", label: "Italic", run: () => run("italic") },
      { key: "underline", icon: "underline", label: "Underline", run: () => run("underline") },
      { key: "strikeThrough", icon: "strike", label: "Strikethrough", run: () => run("strikeThrough") },
    ],
    [
      { key: "h3", icon: "heading", label: "Heading", run: () => block("h3") },
      { key: "insertUnorderedList", icon: "list", label: "Bulleted list", run: () => run("insertUnorderedList") },
      { key: "insertOrderedList", icon: "list-numbered", label: "Numbered list", run: () => run("insertOrderedList") },
      { key: "blockquote", icon: "quote", label: "Quote", run: () => block("blockquote") },
      { key: "pre", icon: "code", label: "Code block", run: () => block("pre") },
    ],
    [
      { key: "left", icon: "align-left", label: "Align left", run: () => align("left") },
      { key: "center", icon: "align-center", label: "Align center", run: () => align("center") },
      { key: "right", icon: "align-right", label: "Align right", run: () => align("right") },
    ],
    [
      { key: "link", icon: "link", label: "Link", run: startLink },
      { key: "clear", icon: "eraser", label: "Clear formatting", run: () => { run("removeFormat"); run("formatBlock", "div"); align("left"); } },
      { key: "undo", icon: "undo", label: "Undo", run: () => run("undo") },
    ],
  ];

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Escape") return onescape();
    if (event.key !== "Enter" || event.isComposing) return;
    if (event.shiftKey) {
      // A new paragraph, so headings and alignment apply to one line. Code keeps its lines together.
      if (around("pre")) return;
      event.preventDefault();
      return run("insertParagraph");
    }
    // In a list, a quote or code, Enter starts a new line; with Ctrl or ⌘ it always sends.
    if (!event.metaKey && !event.ctrlKey && (around("li, pre, blockquote") || openFence(plainText(editor!)))) return;
    event.preventDefault();
    if (readTimer !== undefined) readNow();
    onsubmit();
  }

  // Pasted and dragged words arrive plain; files are the chat's to handle.
  function arrive(text: string): void {
    if (disabled) return;
    if (isLongPaste(text)) onlongpaste(text);
    else run("insertText", text);
  }

  function paste(event: ClipboardEvent): void {
    if (filesFrom(event.clipboardData).length > 0) return;
    event.preventDefault();
    arrive(event.clipboardData?.getData("text/plain") ?? "");
  }

  function drop(event: DragEvent): void {
    if (carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    arrive(event.dataTransfer?.getData("text/plain") ?? "");
  }

  $effect(() => {
    // The first content, once the box exists.
    if (editor && editor.childNodes.length === 0) {
      if (initialHtml !== null) editor.innerHTML = initialHtml;
      else editor.textContent = initialText;
    }
  });
</script>

<svelte:document onselectionchange={refresh} />

<div class="min-w-0">
  {#if toolbar}
    <div class="flex items-center gap-0.5 overflow-x-auto border-b border-line px-1.5 py-1" role="toolbar" aria-label="Formatting">
      {#each groups as tools, index (index)}
        {#if index > 0}<span class="mx-1 h-5 w-px shrink-0 bg-line"></span>{/if}
        {#each tools as tool (tool.key)}
          <button
            type="button"
            class="icon-btn size-9 shrink-0 max-sm:size-10 {active[tool.key] ? 'bg-surface-3! text-ink!' : ''}"
            aria-label={tool.label}
            aria-pressed={tool.key === "undo" || tool.key === "clear" ? undefined : (active[tool.key] ?? false)}
            title={tool.label}
            {disabled}
            onmousedown={(event) => event.preventDefault()}
            onclick={tool.run}
          >
            <Icon name={tool.icon} size={17} />
          </button>
        {/each}
      {/each}
    </div>
    {#if linking}
      <form class="flex gap-2 border-b border-line p-1.5" onsubmit={addLink}>
        <!-- svelte-ignore a11y_autofocus -->
        <input class="field min-w-0 flex-1" aria-label="Link address" placeholder="Paste or type a link" autofocus bind:value={address} />
        <button type="submit" class="btn btn-primary btn-sm" disabled={!address.trim()}>Add link</button>
        <button type="button" class="btn btn-ghost btn-sm" onclick={() => (linking = false)}>Cancel</button>
      </form>
    {/if}
  {/if}
  <div
    bind:this={editor}
    class="rich editor max-h-40 min-h-11 overflow-y-auto px-3.5 py-2.5 text-[15px] break-words whitespace-pre-wrap outline-none! {disabled ? 'opacity-50' : ''}"
    contenteditable={disabled ? "false" : "true"}
    role="textbox"
    tabindex="0"
    aria-label="Message"
    aria-multiline="true"
    aria-disabled={disabled}
    data-placeholder={placeholder}
    oninput={inputEvent}
    onkeydown={keydown}
    onpaste={paste}
    ondrop={drop}
    {onpointerdown}
  ></div>
</div>
