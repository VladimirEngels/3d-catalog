import { h } from "./dom";
import "./avatar.css";

export function initials(name: string): string {
  return name.replace(/[«»]/g, "").trim().split(/\s+/).slice(0, 2).map((word) => [...word][0] ?? "").join("").toUpperCase();
}

export type AccountIdentity = { id: number; name: string; avatarRevision?: string | null };
const channel = new BroadcastChannel("account-identity");
const snapshots = new Map<number, AccountIdentity>();

function apply(identity: AccountIdentity): void {
  snapshots.set(identity.id, identity);
  for (const element of document.querySelectorAll<HTMLElement>(`[data-account-name="${identity.id}"]`)) {
    element.textContent = identity.name;
  }
  for (const element of document.querySelectorAll<HTMLElement>(`[data-account-avatar="${identity.id}"]`)) {
    paintAvatar(element, identity, element.dataset.avatarUrl ?? "");
  }
  window.dispatchEvent(new CustomEvent("account-identity", { detail: identity }));
}
channel.addEventListener("message", (event: MessageEvent<AccountIdentity>) => {
  if (Number.isSafeInteger(event.data?.id) && typeof event.data.name === "string") apply(event.data);
});

export function publishIdentity(identity: AccountIdentity): void {
  const value = { id: identity.id, name: identity.name, avatarRevision: identity.avatarRevision };
  apply(value);
  channel.postMessage(value);
}

function paintAvatar(element: HTMLElement, identity: AccountIdentity, baseUrl: string): void {
  element.textContent = initials(identity.name);
  if (!identity.avatarRevision) return;
  const image = h("img", { src: baseUrl + "?v=" + encodeURIComponent(identity.avatarRevision), alt: "", decoding: "async" });
  image.addEventListener("error", () => image.remove(), { once: true });
  element.append(image);
}

export function userAvatar(identity: AccountIdentity, className: string, context?: number | "admin"): HTMLElement {
  const url = context === "admin" ? `/api/admin/users/${identity.id}/avatar`
    : context ? `/api/teams/${context}/avatars/${identity.id}` : "/api/me/avatar";
  const element = h("span", { class: `account-avatar ${className}`, "aria-hidden": "true",
    "data-account-avatar": String(identity.id), "data-avatar-url": url });
  paintAvatar(element, snapshots.get(identity.id) ?? identity, url);
  return element;
}

export function accountName(identity: AccountIdentity, tag = "span", className = ""): HTMLElement {
  return h(tag, { class: className, "data-account-name": String(identity.id) }, snapshots.get(identity.id)?.name ?? identity.name);
}
