---
name: decks
description: |
  Используй, когда делаешь презентацию или слайды: однофайловая HTML-дека в стиле
  терминала с показом в браузере. НЕ для md-документов и текста доклада.
---

# Деки

## Применимость

Однофайловая HTML-дека: окружение (сплит-терминала, такты, стены) - готовое в `assets/`,
тело слайда пишет агент по `references/slides.md`. Инструмент формы: содержание доклада
(бриф, ядро, сторилайн, раскадровка) - база докладов `skills/talks/SKILL.md`; вход -
заметка доклада (ядро, темы); раскладка по слайдам живёт в деке с черновика. Границы:
общий вид html-файла и текст для человека - соседние базы.

## Эталон

```text
skills/tools/decks/
  SKILL.md
  assets/      theme.css  core.css  steps.css  slides.css  runtime.js  template.html  walls/
  scripts/     new.ts  ascii.ts  wall.ts  steps.ts  check.ts
  references/  slides.md

~/vaults/personal/decks/
  <slug>.html        дека
```

## Реестр правил

### Хранение

- DK-1 Деки живут в `~/vaults/personal/decks/<slug>.html`; каталога нет - создать; имя без
  приставки deck-.
- DK-2 Новая дека - `node ~/.pi/agent/skills/tools/decks/scripts/new.ts <путь>`; `--force`
  перезаписывает существующий файл.

### Окружение

- DK-3 `assets/` не переписывается под деку: цвет только через роли `theme.css`, в
  `<style>` деки литеральных цветов нет. Проверка: `check.ts <дека>` - ok.
- DK-4 Такт - один: нажатие меняет `data-step` на единицу, без transition и animation;
  классы тактов - DS-6.
- DK-5 Атрибуты слайда `data-slug`/`data-title` кормят шапку и дерево; индекс `[NN]`
  подставляет рантайм - DS-7.
- DK-6 Стена - `data-wall` на секции, запечённый html из `assets/walls/`; после правки
  исходников `node wall.ts --bake`, `--check` в `make lint` - DS-9.
- DK-7 Кегль и интервал ascii-блоков подгоняет рантайм - DS-4.
- DK-8 Сдача деки: `check.ts <дека>` -> ok, затем `open <дека>`; геометрию проверять
  headless-замером, скриншоты в чат не вставлять.

## Workflow

Гейты: `new.ts` -> черновик (секции с плейсхолдерами тактов) -> правки по месту -> тело по
`references/slides.md` -> DK-8 -> правки по замечаниям -> прогон (таймер, критерий - слот
минус Q&A; непроговорённый слайд возвращается в черновик).

## Где глубже

- `references/slides.md` - тело слайда: DS-правила, схемы, стены.
- Содержание доклада - `skills/talks/SKILL.md`; заметка доклада -
  `skills/documents/references/talk.md`.
