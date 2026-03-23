# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run setup        # First-time setup: install deps, generate Prisma client, run migrations
npm run dev          # Start dev server with Turbopack on localhost:3000
npm run build        # Production build
npm run lint         # Run ESLint
npm run test         # Run Vitest tests
npm run db:reset     # Reset database
```

## Architecture

UIGen is an AI-powered React component generator. Users describe components in a chat interface; Claude generates code that is rendered live in a sandboxed iframe.

### State Management: Two Core Contexts

**`FileSystemContext`** (`src/lib/contexts/file-system-context.tsx`) owns the virtual file system — all generated files live in memory (no disk writes). It processes tool call results from the AI to create/update/delete files.

**`ChatContext`** (`src/lib/contexts/chat-context.tsx`) wraps Vercel AI SDK's `useChat`, serializes the virtual FS into each request, and coordinates with `FileSystemContext` when the AI responds with tool calls.

### AI Tool Integration

Two tools are defined for Claude to call:
- `str_replace_editor` (`src/lib/tools/str-replace.ts`) — create, view, str_replace, insert operations on files
- `file_manager` (`src/lib/tools/file-manager.ts`) — rename, delete operations

The API route (`src/app/api/chat/route.ts`) uses Vercel AI SDK's `streamText` with these tools. Tool execution mutates the virtual FS via `FileSystemContext`.

### JSX Preview Pipeline

`src/lib/transform/jsx-transformer.ts` uses `@babel/standalone` to transform JSX to JS at runtime. It builds an import map so the iframe can resolve React, Tailwind, and other imports. `PreviewFrame` (`src/components/preview/PreviewFrame.tsx`) renders the result in a sandboxed `<iframe srcdoc>`.

### Data Persistence

SQLite via Prisma (`prisma/schema.prisma`). Chat messages and the virtual file system are serialized to JSON strings in the `Project` model. Anonymous projects are supported (nullable `userId`).

### Auth

JWT sessions via `jose` stored in cookies. Password hashing with `bcrypt`. Users can use the app without signing in; projects are only persisted for authenticated users. Server-side auth lives in `src/lib/auth.ts`.

### Layout

Three-panel resizable layout (via `react-resizable-panels`) in `src/app/main-content.tsx`: chat | preview | code editor. The code editor panel uses Monaco and a file tree. Preview and code editor share a tab switcher.

## Environment

Copy `.env` and add your Anthropic API key:
```
ANTHROPIC_API_KEY=your_key_here
```

The app runs without a key using a mock provider (`src/lib/provider.ts`).
