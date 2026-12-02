# pi-coding-agent - конфиг

Личный конфиг харнеса
[pi-coding-agent](https://github.com/earendil-works/pi-coding-agent): живёт в
`~/.pi/agent`, хранит настройки, темы, скиллы, промпты и субагентов.

## Новая машина

`~/.pi/agent` - клон этого репо; дальше:

```bash
make init                                   # dev-tooling: prettier, typescript (типы extensions)
~/.pi/agent/bin/pi update --extensions
```

`auth.json` и `mcp.json` приходят из `~/credentials/pi/`. После правок кода - `make lint`.

## Чего в репо нет намеренно

`auth.json`, `trust.json`, `sessions/`, `missions/` - секреты и рантайм (gitignored);
`npm/`, `node_modules/`, `bin/` - появляются при установке (источник правды пакетов -
`settings.json:packages`).

Правила Go - форк командного скилла в `skills/go/`; внешним каталогом не подключать.
