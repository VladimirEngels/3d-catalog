const brand = "3D-Каталог";
const separator = " — ";

const routeLabels: Readonly<Record<string, string>> = {
  "admin-audit.html": "Журнал системы",
  "admin-teams.html": "Команды",
  "admin-users.html": "Пользователи",
  "admin.html": "Статистика системы",
  "collections.html": "Коллекции",
  "invite.html": "Приглашение",
  "jobs.html": "Конвертация",
  "log.html": "Журнал",
  "login.html": "Вход",
  "members.html": "Участники",
  "model.html": "Карточка модели",
  "profile.html": "Профиль",
  "register.html": "Регистрация",
  "settings.html": "Настройки",
  "summary.html": "Сводка",
  "upload.html": "Добавить модель",
};

export function pageTitle(path: string, detail?: string): string {
  const page = path.split("/").at(-1) ?? "";
  const label = detail?.trim() || (Object.hasOwn(routeLabels, page) ? routeLabels[page] : "");
  if (!label) return brand;
  const normalized = label.toLowerCase();
  if (normalized === brand.toLowerCase() || normalized.endsWith(separator + brand.toLowerCase())) return label;
  return normalized === "каталог" ? label : label + separator + brand;
}

export function setPageTitle(detail?: string): void {
  document.title = pageTitle(location.pathname, detail);
}
