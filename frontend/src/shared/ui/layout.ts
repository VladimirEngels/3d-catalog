import "@shared/styles/index.css";
import { getSession } from "@shared/session";
import { h } from "./dom";
import { buildSidebar } from "./sidebar";

export async function mountLayout(
  active: string,
  area: "team" | "admin" = "team",
): Promise<HTMLElement> {
  const session = await getSession();
  const main = h("main", { class: "main" });
  const sidebar = buildSidebar(session, active, area);

  document.body.replaceChildren(h("div", { class: "layout" }, sidebar, main));
  return main;
}

export function pageHead(
  title: string,
  subtitle?: string,
  actions: HTMLElement[] = [],
): HTMLElement {
  const head = h("div", { class: "page-head" }, h("h1", {}, title));

  if (subtitle) {
    head.append(h("span", { class: "sub" }, subtitle));
  }
  if (actions.length > 0) {
    head.append(h("div", { class: "actions" }, ...actions));
  }
  return head;
}
