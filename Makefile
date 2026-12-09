.PHONY: install frontend build release serve-release test

install:
	cd frontend && npm ci

frontend:
	cd frontend && npm run dev

build:
	cd frontend && npm run build

release:
	cd frontend && npm run release

serve-release:
	cd frontend && npm run serve:release

test:
	cd frontend && npm run test:release
