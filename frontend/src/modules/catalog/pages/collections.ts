import { can, getSession } from "@shared/session";
import { confirmAction, showMessage } from "@shared/ui/dialog";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { icon, type IconName } from "@shared/ui/icons";
import { mountLayout, pageHead } from "@shared/ui/layout";
import { ApiError } from "@shared/api/http";
import { deleteCollection, getCollections, renameCollection, setCollectionVisibility, type Collection, type CollectionVisibility } from "../api";
import { buildCollectionCover } from "../components/collection-cover";
import { openCreateCollectionDialog, openNameDialog } from "../components/collection-dialogs";
import "./collections.css";

const main = await mountLayout("collections");
const session = await getSession();
if (!session.team) {
  location.href = "/pages/catalog.html";
  await new Promise(() => {});
}
const teamId = session.team!.teamId;
const canShare = can(session, "collections");
type Filter = "all" | CollectionVisibility;
const tabs: [Filter, string, IconName][] = [
  ["all", "Все", "grid"], ["shared", "Общие", "users"], ["private", "Личные", "lock"],
];
const emptyTitles: Record<Filter, string> = {
  all: "У вас пока нет коллекций",
  shared: "В рабочем пространстве пока нет доступных общих коллекций",
  private: "У вас пока нет личных коллекций",
};
const plural = new Intl.PluralRules("ru");
function countText(count: number, one: string, few: string, many: string): string {
  const form = plural.select(count);
  return `${count} ${form === "one" ? one : form === "few" ? few : many}`;
}
function glyph(name: IconName): SVGSVGElement {
  const image = icon(name);
  image.setAttribute("aria-hidden", "true");
  return image;
}
let filter: Filter = "all";
let collections: Collection[] = [];
let cards = new Map<number, HTMLElement>();
const total = h("p", { class: "collections-total muted" });
const status = h("span", { class: "collections-status", role: "status" });
const results = h("div", { class: "collections-results" });
const grid = h("div", { class: "collections-grid" });
const nav = h("div", { class: "collections-tabs", role: "group", "aria-label": "Видимость коллекций" });
const indicator = h("span", { class: "collections-indicator", "aria-hidden": "true" });
const filterButtons = tabs.map(([value, label, symbol]) => {
  const count = h("span", { class: "collections-count" });
  const button = h("button", { type: "button", "aria-pressed": "false" }, glyph(symbol), label, count);
  button.addEventListener("click", () => { filter = value; render(); });
  nav.append(button);
  return { value, button, count };
});
nav.append(indicator);
const search = h("input", {
  type: "search", placeholder: "Найти коллекцию…", "aria-label": "Поиск по названию коллекции",
}) as HTMLInputElement;
const sort = h("select", { "aria-label": "Сортировка коллекций" },
  h("option", { value: "name" }, "По названию"),
  h("option", { value: "count" }, "По числу моделей"),
  h("option", { value: "date" }, "Сначала новые"),
) as HTMLSelectElement;
const headingButton = h("button", { type: "button", class: "btn primary" }, glyph("plus"), "Создать коллекцию");
const newCard = h("button", { type: "button", class: "collection-new" }, glyph("plus"), "Новая коллекция");
headingButton.addEventListener("click", create);
newCard.addEventListener("click", create);
search.addEventListener("input", () => render(false));
sort.addEventListener("change", () => render());
new ResizeObserver(positionIndicator).observe(nav);
main.append(h("section", { class: "collections-library" },
  pageHead("Коллекции", undefined, [headingButton]), total, nav,
  h("div", { class: "collections-tools" }, h("div", { class: "collections-search" }, glyph("search"), search), sort),
  results, status));

function move(target: HTMLElement, frames: Keyframe[], duration: number): Animation | undefined {
  if (document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  return target.animate(frames, { duration, easing: "cubic-bezier(.22, 1, .36, 1)" });
}

function positionIndicator(): void {
  const active = filterButtons.find((entry) => entry.value === filter)!.button;
  indicator.style.width = active.offsetWidth + "px";
  indicator.style.transform = `translateX(${active.offsetLeft}px)`;
}

function buildCard(collection: Collection): HTMLElement {
  const href = `/pages/catalog.html?collection=${collection.id}`;
  const privateCollection = collection.visibility === "private";
  const link = h("a", { href, class: "collection-link" },
    buildCollectionCover(teamId, collection),
    h("div", { class: "collection-info" },
      h("h2", { title: collection.name }, collection.name),
      h("div", { class: "collection-meta" },
        h("span", {}, countText(collection.modelCount, "модель", "модели", "моделей")),
        h("span", { class: "collection-scope" }, glyph(privateCollection ? "lock" : "users"),
          privateCollection ? "Личная" : "Общая"))));
  const card = h("article", { class: "collection-card" }, link);
  const menuId = "collection-actions-" + collection.id;
  const trigger = h("button", {
    class: "collection-more", type: "button", popovertarget: menuId, "aria-label": `Действия: ${collection.name}`,
  }, glyph("more"));
  const menu = h("div", { class: "collection-menu", popover: "auto", id: menuId },
    h("a", { href }, glyph("folder"), "Открыть"));
  function action(label: string, symbol: IconName, run: () => void, danger = false): void {
    const control = h("button", { type: "button", class: danger ? "collection-delete" : "" }, glyph(symbol), label);
    control.addEventListener("click", () => { menu.hidePopover(); run(); });
    menu.append(control);
  }
  if (collection.canManage) action("Переименовать", "settings", () => {
    openNameDialog("Переименовать коллекцию", "Сохранить", collection.name, async (name) => {
      await renameCollection(teamId, collection.id, name);
      await load("Название коллекции обновлено", collection.id);
    });
  });
  if (collection.canChangeVisibility) action(privateCollection ? "Сделать общей" : "Сделать личной",
    privateCollection ? "users" : "lock", async () => {
      const text = privateCollection
        ? "После изменения видимости коллекция станет доступна участникам текущего рабочего пространства."
        : "После изменения видимости другие участники потеряют доступ к этой коллекции.";
      if (!await confirmAction("Изменить видимость?", text, "Изменить")) return;
      try {
        try {
          await setCollectionVisibility(teamId, collection.id, privateCollection ? "shared" : "private");
        } catch (error) {
          if (!privateCollection || !(error instanceof ApiError) || error.details?.privateModels !== true) throw error;
          if (!await confirmAction("Исключить личные модели?",
            "Личные модели останутся в каталоге с прежним доступом. Они будут убраны из этой коллекции.", "Исключить и открыть")) return;
          await setCollectionVisibility(teamId, collection.id, "shared", true);
        }
        await load(privateCollection ? "Коллекция стала общей" : "Коллекция стала личной", collection.id);
      } catch (error) { showMessage("Не удалось изменить видимость", errorText(error)); }
    });
  if (collection.canManage) action("Удалить", "close", async () => {
    if (!await confirmAction(`Удалить коллекцию «${collection.name}»?`, "Модели останутся в каталоге.", "Удалить")) return;
    try {
      await deleteCollection(teamId, collection.id);
      move(card, [{ opacity: 1 }, { opacity: 0 }], 200);
      await load("Коллекция удалена");
    } catch (error) { showMessage("Не удалось удалить коллекцию", errorText(error)); }
  }, true);
  card.append(trigger, menu);
  return card;
}

function render(animate = true): void {
  for (const { value, button, count } of filterButtons) {
    button.setAttribute("aria-pressed", String(filter === value));
    count.textContent = String(collections.filter((c) => value === "all" || c.visibility === value).length);
  }
  positionIndicator();
  total.textContent = countText(collections.length, "доступная коллекция", "доступные коллекции", "доступных коллекций");
  const query = search.value.trim().toLocaleLowerCase("ru");
  const filtered = collections.filter((c) =>
    (filter === "all" || c.visibility === filter) && c.name.toLocaleLowerCase("ru").includes(query));
  filtered.sort((a, b) => {
    if (sort.value === "count" && a.modelCount !== b.modelCount) return b.modelCount - a.modelCount;
    if (sort.value === "date" && a.createdAt !== b.createdAt) return b.createdAt.localeCompare(a.createdAt);
    return a.name.localeCompare(b.name, "ru") || a.id - b.id;
  });
  const canCreateHere = filter !== "shared" || canShare;
  const hint = query ? "Измените поисковый запрос."
    : filter === "private" ? "Создайте личную коллекцию, чтобы организовать модели для собственных задач."
    : canCreateHere ? "Создайте коллекцию, чтобы собрать модели в подборку." : "";
  const empty = h("div", { class: "collections-empty" },
    h("strong", {}, query ? "Коллекции не найдены" : emptyTitles[filter]),
    hint ? h("p", { class: "muted" }, hint) : null);
  grid.replaceChildren(...filtered.map((c) => cards.get(c.id)!), ...(canCreateHere && !query ? [newCard] : []));
  results.replaceChildren(...(filtered.length ? [] : [empty]), ...(grid.childElementCount ? [grid] : []));
  if (animate) move(results, [{ opacity: .72 }, { opacity: 1 }], 200);
}

async function load(message = "", changedId?: number): Promise<void> {
  try {
    const latest = await getCollections(teamId);
    const previous = new Map(collections.map((c) => [c.id, c]));
    cards = new Map(latest.map((c) => [c.id,
      JSON.stringify(previous.get(c.id)) === JSON.stringify(c) ? cards.get(c.id)! : buildCard(c)]));
    collections = latest;
    render();
    if (changedId && cards.get(changedId)?.isConnected) {
      move(cards.get(changedId)!, [{ opacity: .65, transform: "scale(.985)" }, { opacity: 1, transform: "none" }], 220);
    }
    status.textContent = message;
  } catch (error) {
    results.replaceChildren(h("div", { class: "empty-box" }, h("b", {}, "Не удалось загрузить коллекции"), errorText(error)));
  }
}

function create(): void {
  openCreateCollectionDialog(teamId, canShare, filter === "shared" && canShare ? "shared" : "private", (visibility, id) => {
    if (filter !== "all") filter = visibility;
    search.value = "";
    void load("Коллекция создана", id);
  });
}

results.textContent = "Загрузка коллекций…";
await load();
