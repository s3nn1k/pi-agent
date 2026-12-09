---
name: decks
description: |
  Дека, слайды, презентация: однофайловая HTML-дека в стиле терминала с показом в
  браузере. НЕ для md-документов и текста доклада.
---

# Деки

## Применимость

Однофайловая HTML-дека: окружение и стили блоков - готовые в `assets/`, слайды агент пишет
по шаблонам `references/patterns.md`, разметку и пределы берёт из `references/blocks.md`.
Вход - заметка доклада текстом или файлом: слайды - по её сообщениям, пункт плана даёт
столько слайдов, сколько нужно. Заметку сборка не правит. Границы: содержание доклада -
база докладов `skills/talks/SKILL.md`; общий вид html-файла и текст для человека -
соседние базы.

## Эталон

```text
skills/tools/decks/
  SKILL.md
  assets/      theme.css  core.css  steps.css  slides.css  runtime.js  template.html  walls/
  scripts/     deck.ts  new.ts  steps.ts  wall.ts  (+ тесты)
  references/  blocks.md  patterns.md

~/vaults/personal/decks/
  <slug>.html        дека; slug - как у заметки
```

Порядок: `build` -> секции после якоря `<!-- SLIDES -->` -> `check` -> `measure` ->
`open`.

## Команды

| Команда                          | Что делает                                                     | Гейт        |
| -------------------------------- | -------------------------------------------------------------- | ----------- |
| `deck.ts build <дека> [--force]` | каркас: обвязка, стены, якорь `<!-- SLIDES -->`                | файл создан |
| `deck.ts check <дека>`           | разметка, классы, пределы                                      | ok          |
| `deck.ts measure <дека>`         | геометрия на каждый такт: 1440x900, 1100x700, свёрнутая панель | ok          |

Скрипты зовут как `node skills/tools/decks/scripts/deck.ts <команда> <дека>`. Скриншоты в
чат не вставлять.

## Где глубже

- `references/blocks.md` - что пишет агент: секция, блоки, такты, пределы, стены.
- `references/patterns.md` - шаблоны слайда: хореография тактов, примеры, "не делать".
- Содержание доклада - `skills/talks/SKILL.md`; заметка доклада -
  `skills/documents/references/talk.md`.
