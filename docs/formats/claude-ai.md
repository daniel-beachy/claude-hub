# claude.ai export format

2026-12-20 · The shape of a real claude.ai account export, for building the importer. Keys, types and rough counts only; nothing here is content. The made-up fixtures in `fixtures/claude-ai/` follow it.

## Files

The export is a manifest and one ZIP per category and part. This one had eight files, all part 0. A larger export presumably adds `conversations-001.zip` and so on (not seen yet).

`manifest-<uuid>-<unix time>-<8 hex>-<YYYY-MM-DD-HH-MM-SS>.json`: `version` ("1.0"), `created_at`, `total_files`, `instructions`, `data_files[]` of `{batch_index, part, category, filename, export_url}`. **`export_url` is a private download link: never commit, log or store it.**

| ZIP | Inside | Use |
|---|---|---|
| `conversations-000.zip` | `conversations.json` | Import |
| `projects-000.zip` | `projects/<uuid>.json`, one per project | Import |
| `memories-000.zip` | `memories/<account uuid>.json` | Setup inventory only (Q13) |
| `claude_code_cloud-000.zip` | `claude_code_cloud/*.json`, `claude_code_cloud/channels/*.json` | Setup inventory: routines only (Q13) |
| `light_metadata-000.zip` | `users.json`, `login_history.json` (sign-in times and IP addresses) | Never parse |
| `feedback-000.zip` | `reflections/<account uuid>.json` (yes, that folder name) | Skip |
| `reflections-000.zip` | `reflections/<account uuid>/time_spent.json` | Skip |
| `frames-000.zip` | `artifacts/artifacts.json` (published artifacts: titles, dates, view counts) | Skip |

Times are ISO 8601 with microseconds: `…Z` in conversations and cloud files, `…+00:00` in projects, memories and the manifest. Normalize to UTC.

## conversations.json

An array of chats, in no useful order. Every chat has exactly these keys:

```
uuid, name (may be ""), summary (may be ""), created_at, updated_at, account.uuid, chat_messages[]
```

No project, read status, archived or starred field. An empty chat has `chat_messages: []`.

Every message has exactly these keys:

```
uuid, parent_message_uuid, sender ("human" | "assistant"), text, content[], created_at, updated_at, attachments[], files[]
```

- **Tree:** a root's parent is `00000000-0000-4000-8000-000000000000`. Parents come before children in the file. Several roots mean the first message was edited. About 1 chat in 20 branches; the newest leaf was always the last message in the file. Two messages in a row can have the same sender.
- **Ending:** every non-empty chat ends on an assistant message. A few of those have no text: `text: ""` and often `content: []`.
- **`updated_at` on a chat** is older than its last message in almost half the chats, and at least a day newer in a third.
- **`text`** is the content flattened, with this where a tool ran:

  ````
  ```
  This block is not supported on your current device yet.
  ```
  ````

  It's never in a `text` block of `content[]`, so read those instead. Where `text` had something and `content[]` had no text block, it was only placeholders or whitespace.
- **`attachments[]`**: `file_name` (often ""), `file_size`, `file_type` (such as "txt", "pdf", "text/plain", or ""), `extracted_content`.
- **`files[]`**: `file_uuid`, `file_name` (sometimes ""). The files themselves aren't in the export.

### Content blocks

Every block has `type`, `start_timestamp`, `stop_timestamp` (often null) and `flags`.

| Type | Sender | Other keys | Import |
|---|---|---|---|
| `text` | both | `text`, `citations[]` (`uuid`, `start_index`, `end_index`, `details.type`, `details.url`), `citations_grouping_mode`, `voice_spoken_chars` | Yes: `text` |
| `injected_prompt_block` | human | `prompt`, `injection_source` (`memory_block_head`, `date_note` and others), `initial_turn_only`, `skip_on_truncated_continuation` | Never. Only `memory_block_head` is read, for the project link |
| `image` | human | `file_uuid`, `source` | Name only, through `files[]` |
| `document` | human | `file_uuid`, `title` | Name only, through `files[]` |
| `thinking` | assistant | `thinking` (always ""), `summaries[].summary`, `cut_off`, `truncated`, `hidden`, `thinking_hidden`, `signature`, `alternative_display_type` | No |
| `tool_use` | assistant | `id`, `name`, `input`, `integration_name`, `tool_origin`, `display_content`, `approval_*` and others | No, except an `artifacts` call's `input.title` |
| `tool_result` | assistant, rarely human | `tool_use_id`, `name`, `content[]` (`text`, `knowledge`, `image`, `image_gallery`), `is_error`, `structured_content`, `meta`, `display_content` | No |
| `flag` | assistant | `helpline` | No |
| `voice_note` | assistant | `title`, `text` | No (seen once; its message had `text` blocks too) |

### Which project a chat is in

Not stated. A `memory_block_head` prompt lists memory files, one path per line:

```
/projects/<uuid>/some-file.md …      a file of an expanded project
/projects/<uuid>/ — <project name>   a collapsed project
```

No chat had more than one expanded project, which fits it being the chat's own, but nothing in the export proves it. About 1 chat in 8 had one.

## projects/<uuid>.json

`uuid`, `name` (may be ""), `description`, `is_private`, `is_starter_project`, `prompt_template` (the instructions; may be ""), `created_at`, `updated_at`, `creator` (`uuid`, `full_name`), `docs[]` (`uuid`, `filename`, `content`, `created_at`).

## memories/<account uuid>.json

`account_uuid`, `project_memories` (an object **keyed by project uuid**, each a string), `memory_files[]` (`path`, `content`, `updated_at`). Paths are Markdown files under folders such as `/projects/<uuid>/`.

## claude_code_cloud/

Each file is `{"claude_code_cloud": [...]}`.

- `routines.json`: `routine_id`, `agent_id`, `name`, `prompt`, `prompt_withheld`, `enabled`, `schedule.cron`, `schedule.run_once_at`, `created_at`, `updated_at`, `ended_at`.
- `routine_runs.json`: `routine_id`, `scheduled_for`, `started_at`, `finished_at`, `status`, `session_id`.
- `channel_session_transcripts.json`: sessions belonging to a channel, almost all tool calls. **None of the routine runs' sessions were in it**, so the text of scheduled cloud runs isn't in the export.
- Also `agents.json`, `project_files.json`, `channel_memory_files.json`, `channels/channels.json`, `channels/memberships.json`, `channels/messages.json`.
