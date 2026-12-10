import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";

const target = document.getElementById("app")!;
// Drop the loading placeholder index.html paints while the bundle arrives.
target.replaceChildren();
const app = mount(App, { target });

export default app;
