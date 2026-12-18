# Движки: SearXNG, camofox, гейт и лимиты

Локальный стек: SearXNG (HTTP JSON API) - поиск, camofox (REST + Chromium) -
чтение страниц. CLI-слой - `scripts/web.ts`, оркестрация -
`scripts/research.ts`, конфиг стека - `scripts/compose.yml` и
`scripts/searxng/settings.yml`. Секреты и адреса читаются из `scripts/.env`
(создаёт `init`) и перекрываются одноимёнными env-переменными.

| Переменная        | Default                 | Смысл                                 |
| ----------------- | ----------------------- | ------------------------------------- |
| `SEARXNG_URL`     | `http://localhost:9388` | адрес SearXNG                         |
| `SEARXNG_POOL`    | встроенные 23 движка    | пул для выборки, через запятую        |
| `SEARXNG_SUBSET`  | `3`                     | сколько движков на запрос             |
| `SEARXNG_ENGINES` | `bing,qwant,mojeek`     | стабильный набор для повтора выдачи   |
| `CAMOFOX_URL`     | `http://localhost:9377` | адрес camofox                         |
| `CAMOFOX_API_KEY` | из `.env`               | ключ camofox; пусто - без авторизации |

## SearXNG: поиск

- Запрос: `GET /search` с `format=json`, `q`, опционально `language` (`--lang`),
  `time_range` (`--time`) и `engines`; `Accept: application/json`, таймаут 20 с.
  Пустые параметры в URL не попадают.
- Пул и выборка: на каждый запрос - случайная выборка `SEARXNG_SUBSET` движков
  из пула без повторов; `--engines a,b` перекрывает выборку, пустой пул даёт
  стабильный набор.
- Повтор: 0 результатов без `--engines` - один повтор на `SEARXNG_ENGINES`.
  Снова 0 - громкая ошибка с именами недоступных движков
  (`unresponsive_engines`) или текстом поля `error`; честный ноль - `[]` и
  заметка `{"note":"searxng: no results","engines":N}` в stderr.
- Ответ: `results[]` -> `title`, `url`, `content` -> `snippet`, `engine`.
  Не-2xx - `SearXNG <status>: <хвост тела>`; не-JSON тело или `results` не
  массив - `unexpected payload` с хвостом. Тихий `[]` не подменяет сбой.
- После маппинга: соцсети отброшены (`socialBlocked`), срез по `--max` (default
  10, не положительное целое - ошибка до запроса).
- `settings.yml`: `use_default_settings`, форматы `html` и `json` (без `json`
  API закрыт), `autocomplete: ""`, `limiter: false`, порт 8080 внутри
  контейнера.
- `compose.yml`: образ закреплён по digest, порт только на `127.0.0.1:9388`,
  `SEARXNG_SECRET` из `.env` (без него стек не стартует), `cap_drop: ALL`, mem
  1g.

## camofox: чтение страниц

REST-поверхность (все вызовы с таймаутом 60 с):

| Вызов                      | Тело и параметры              | Ответ                |
| -------------------------- | ----------------------------- | -------------------- |
| `POST /tabs`               | `userId`, `sessionKey`, `url` | `tabId`, `url`       |
| `POST /tabs/{id}/evaluate` | `userId`, `expression`        | `{ result: string }` |
| `GET /tabs/{id}/snapshot`  | `userId`                      | снимок и `title`     |
| `POST /tabs/{id}/extract`  | `userId`, `schema`            | JSON по схеме        |
| `POST /tabs/{id}/scroll`   | `userId`, `direction: "down"` | подтверждение        |
| `DELETE /tabs/{id}`        | `userId`                      | закрытие таба        |

- Авторизация: `Authorization: Bearer $CAMOFOX_API_KEY` - на `evaluate`; нет
  ключа - вызовы без заголовка (`camofox_auth: false` в health).
- Форматы `--format`:
  - `readability` (default): `scripts/camofox/Readability.js` инжектится в
    `evaluate`, результат - `{title, text}`; пустой текст - fallback на
    `document.body.innerText`;
  - `text` - `innerText`; `html` - `outerHTML`; `snapshot` - снимок страницы.
- `--selector CSS` и `--schema JSON` побеждают формат: selector -
  `querySelectorAll`, тексты узлов через пустую строку плюс счётчик
  `selectorMatched`; schema - сначала `GET tabs/{id}/snapshot` (строит
  ref-table, результат не используется), затем `POST tabs/{id}/extract`, ответ
  печатается JSON. Поле `format` в результате показывает `selector`/`schema`.
- Порядок `fetch`: гейт по запрошенному адресу -> `POST /tabs` -> гейт по `url`
  из ответа, если сервер его вернул -> `--scroll` и гейт по `location.href` ->
  пауза `--wait` (default 800 мс) -> гейт -> чтение (`--schema` - сперва
  `GET tabs/{id}/snapshot` для ref-table) -> `DELETE` в `finally`.
- Лимиты: тело ответа до 8 МБ (по `content-length` и по факту), `--max-chars`
  (default 20000) режет текст с маркером усечения, `chars` - полная длина.
- Жизненный цикл: `SIGINT`/`SIGTERM` закрывают таб перед выходом; провал
  `DELETE` не глотается - `{"tab_leak":...,"error":...}` в stderr, ошибка чтения
  остаётся главной.
- `compose.yml`: образ закреплён по digest, порт только на `127.0.0.1:9377`,
  `cap_drop: ALL`, `no-new-privileges`, `tmpfs` на `/tmp` и кэш, mem 2g,
  pids 1024.

## SSRF-гейт

`scripts/lib/url-validation.mjs` - форк upstream с тремя расхождениями: резолв
через `dns.lookup` (getaddrinfo, видит `/etc/hosts` и mDNS, как браузер), fail
closed на ошибке резолва, IPv4-mapped IPv6 в обеих записях (dotted и hex).

- Синхронная часть: схемы только `http`/`https`; IPv4 - 127/8, 169.254/16, RFC
  1918, 100.64/10, 0/8, TEST-NET, multicast, reserved; IPv6 - `::1`, адреса с
  префиксом `fe80:`, `fc`/`fd` (fc00::/7), `ff` (ff00::/8); хосты `localhost` и
  `*.localhost`, TLD `.internal`/`.local`/`.lan`, метаданные облаков по имени.
- Дыра в IPv6-списке: link-local режется префиксом `fe80:`, а не диапазоном
  `fe80::/10` - `fe81::` ... `febf::` гейт пропускает.
- DNS-часть: имя резолвится, каждый адрес из `dns.lookup` проходит ту же
  проверку (с той же дырой в `fe80::/10`), приватный адрес - блок; нерезолвимое
  имя - блок. DNS-rebinding не закрывается: браузер резолвит независимо.
- Границы: проверяется адрес верхнего документа на перечисленных шагах `fetch`;
  подфреймы и навигация, случившаяся после последней проверки, не проверяются.

## research: оркестрация

- Поиск на `--sources x 2` (default 3 -> 6), в работу идут топ `--sources`.
- Short-circuit: сниппеты топ-N длиннее 600 символов и покрывают все термы
  запроса длиннее 3 символов - дайджест из сниппетов, браузер не поднимается.
  `--no-browse` - то же принудительно, при любых сниппетах.
- Иначе чтение топ-N через camofox `readability` с `--max-chars` = бюджет /
  `sources` (default 12000 / 3 = 4000), последовательно; ошибка источника -
  `{error}` в его строке, дайджест собирается из остальных.

## health

Гейт готовности - пинги `GET SEARXNG_URL/healthz` и `GET CAMOFOX_URL/health` с
таймаутом 3 с: `ok`, `http-<status>` или `down: <причина>`. Исключение не
всплывает - объект статусов и exit 0. `camofox_auth` - признак заданного ключа.
Этим же пингом `init` ждёт готовности после `up -d` и `restart searxng`.
