import { getCurrentUser } from "../api";
import { h } from "@shared/ui/dom";
import { icon, type IconName } from "@shared/ui/icons";
import { publicLayout } from "../components/public-layout";

const register = "/pages/register.html";
const login = "/pages/login.html";
const features: [IconName, string, string][] = [
  ["folders", "Каталог моделей", "Собирайте модели, версии и текстуры. Ищите по тегам и организуйте файлы в коллекции."],
  ["jobs", "Конвертация форматов", "Преобразуйте модели между OBJ, STL, PLY и GLB и сохраняйте исходники."],
  ["chart", "Контроль качества", "Сравнивайте геометрию и внешний вид исходника и результата."],
  ["users", "Командная работа", "Работайте в общем каталоге команды и храните личные модели в том же пространстве."],
];

const demo = h("div", { class: "public-demo-stage" }, h("div", { class: "public-demo-fallback", "aria-hidden": "true" }));
const wire = h("button", { type: "button", class: "btn public-demo-wire", hidden: "", "aria-pressed": "false" },
  icon("grid"), "Каркас") as HTMLButtonElement;
const action = h("div", { class: "public-actions" },
  h("a", { class: "btn primary", href: register }, "Начать работу"), h("a", { class: "btn", href: login }, "Войти в систему"));

publicLayout(h("main", { class: "public-width public-home" },
  h("section", { class: "public-hero" },
    h("div", { class: "public-intro" },
      h("p", { class: "public-kicker" }, icon("box"), "Рабочее пространство для 3D"),
      h("h1", {}, h("span", {}, "Управляйте моделями."), h("span", {}, "Создавайте больше.")),
      h("p", {}, "3D-Каталог объединяет хранение, конвертацию и проверку качества моделей в одном рабочем пространстве."),
      action),
    h("figure", { class: "public-demo" },
      h("figcaption", {}, h("span", { class: "public-demo-icon" }, icon("box")), h("strong", {}, "3D-просмотр"), h("span", { class: "public-demo-tag" }, "Демо")),
      demo, h("div", { class: "public-demo-toolbar" }, h("span", {}, "Перетащите, чтобы повернуть"), wire))),
  h("div", { class: "public-format-row", "aria-label": "Поддерживаемые форматы" },
    ...["OBJ", "GLB", "glTF", "PLY", "STL"].map(format => h("span", { class: "public-format" }, format))),
  h("section", { id: "features", class: "public-features" },
    h("h2", {}, "Весь процесс работы в одной системе"),
    h("div", { class: "public-feature-grid" }, ...features.map(([symbol, title, text]) =>
      h("article", {}, h("span", { class: "public-feature-icon" }, icon(symbol)), h("h3", {}, title), h("p", {}, text))))),
  h("section", { class: "public-final" },
    h("div", {}, h("h2", {}, "Ваши модели. Ваше пространство."),
      h("p", {}, "Создайте аккаунт, чтобы собрать каталог и пригласить команду.")),
    h("a", { class: "btn primary", href: register }, "Создать аккаунт"))));

void import("../components/public-demo").then(({ mountDemo }) => mountDemo(demo, wire)).catch(() => {});

void getCurrentUser().then((session) => {
  if (!session) return;
  const href = session.user.isAdmin ? "/pages/admin.html" : "/pages/catalog.html";
  const label = session.user.isAdmin ? "Открыть админ-панель" : "Открыть каталог";
  action.replaceChildren(h("a", { class: "btn primary", href }, label));
}).catch(() => {});
