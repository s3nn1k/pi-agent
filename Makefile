SHELL := /bin/sh
.PHONY: init lint test

PRETTIER := npx --no-install prettier
TSC := npx --no-install tsc

# Install dev tooling (formatter/typecheck). Types for extensions resolve via the
# @earendil-works/pi-coding-agent devDep — no manual symlink needed.
init:
	npm install

# Format everything in place (Prettier — same as nvim/conform) + typecheck; exits non-zero on errors.
lint:
	$(PRETTIER) --write .
	$(TSC) -p tsconfig.json
	node skills/tools/decks/scripts/wall.ts --check
	node skills/tools/decks/scripts/steps.ts --check

test:
	node --test $$(find extensions skills/tools/decks/scripts -name '*.test.ts' | tr '\n' ' ')
	python3 -B -m unittest discover -s tests -p 'test_*.py'
