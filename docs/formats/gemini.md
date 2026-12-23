# Gemini Takeout format

2026-12-23 · The shape of a real Google Takeout of Gemini activity, for building the importer. Markup, key names and rough counts only; nothing here is content. The made-up fixtures in `fixtures/gemini/` follow it.

## Files

One ZIP, `takeout-<YYYYMMDD>T<HHMMSS>Z-<n>-<part>.zip`, holding all of the owner's chosen Google data. Read only these paths:

| Path | What |
|---|---|
| `Takeout/My Activity/Gemini Apps/MyActivity.html` | Every Gemini Apps record (about 8,800, 65 MB). No JSON copy came with it |
| `Takeout/My Activity/Gemini Apps/<name>-<16 hex>.<ext>` | Uploaded files: mostly `.wav` recordings, then screenshots, PDFs and ZIPs |
| `Takeout/Gemini in Workspace/Conversation History/conversation_<number>.txt` | Gemini in Workspace chats, JSON |
| `Takeout/Gemini/gemini_scheduled_actions_data.html` | Scheduled actions (skip) |

## MyActivity.html

`<html><head><title>…</title><style>…</style></head><body><div class="mdl-grid">`, then one record per action, **newest first**:

```html
<div class="outer-cell mdl-cell mdl-cell--12-col mdl-shadow--2dp"><div class="mdl-grid">
  <div class="header-cell mdl-cell mdl-cell--12-col"><p class="mdl-typography--title">Gemini Apps<br></p></div>
  <div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">
    Prompted&nbsp;<prompt text><br>
    [Attached 2 files.<br>- &nbsp;<a href="<file>">name</a><br>- &nbsp;<a href="<file>">name</a><br>]
    [<a href="<file>.wav">Audio included.</a><br>]
    [1 generated image.<br>]
    Aug 6, 2025, 1:50:00 PM PST<br>
    <reply HTML: p, ul, ol, li, strong, em, h1–h4, hr, code, pre, table, blockquote, a>
    <br>
  </div>
  <div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1 mdl-typography--text-right">
    [<img src="<file>" class="image-preview"><br>]
  </div>
  <div class="content-cell mdl-cell mdl-cell--12-col mdl-typography--caption">
    <b>Products:</b><br>&emsp;Gemini Apps<br>
    <b>Details:</b><br>&emsp;https://gemini.google.com/app/<hex>: <a href="https://gemini.google.com/app/<hex>">https://gemini.google.com/app/<hex></a><br>
    <b>Why is this here?</b><br>&emsp;This activity was saved to your Google Account because …
  </div>
</div></div>
```

(Line breaks and brackets added here for reading; brackets mark optional parts. The file has no line breaks except inside replies.)

- **Kinds**, by the body's first words: `Prompted` (about 92%), `Cleared previous feedback` (no reply, no Details), `Created Gemini Canvas titled` (followed by a title or code, no Details), `Live Prompt` (a scheduled action, with Details), and a handful with no leading word.
- **Chat ID:** every record with Details has at least one `gemini.google.com/app/<hex>` link; about 40 have two to four, and the first is usually the record's own (the others are chats it refers to). About 2,500 chats: half have one prompt, a few have more than 100. Chats overlap in time.
- **Time:** `<Mon> <D>, <YYYY>, <h>:<mm>:<ss>` + U+202F + `AM|PM PST`. Always `PST`, even in summer, and it means fixed UTC−8: uploads were stamped about an hour before the screenshots in them, whose names use local daylight time.
- **Text:** HTML entities throughout (`&quot;`, `&amp;`, `&#39;`, `&lt;`). The prompt is plain text with `<br>` for line breaks; some prompts hold pasted code.
- **Uploads:** link text is the original name; `href` is the file in the same folder with `-<16 hex>` before the extension, URL-encoded. About 1 prompt in 16 has some.
- **Empty replies:** under 1% of prompts have nothing after the time.

## Gemini in Workspace

```
title, creation_time, last_modification_time,
conversation_turns[] : list of [ {user_turn: {prompt, turn_index, turn_last_modified}},
                                 {system_turn: {text[]: {data}, citations[]: {display_text, url}, turn_index, turn_last_modified}} ]
```

Times are ISO 8601 UTC.
