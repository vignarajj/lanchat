import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";
import { followVisibleHeight } from "./lib/visible-height.ts";
import { watchPage } from "./lib/diagnostics.ts";

watchPage(window, document);

const target = document.getElementById("app")!;
// Drop the loading placeholder index.html paints while the bundle arrives.
target.replaceChildren();
const app = mount(App, { target });
followVisibleHeight();

export default app;
