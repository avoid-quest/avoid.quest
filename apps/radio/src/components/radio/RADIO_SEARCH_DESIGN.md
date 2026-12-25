# Unified station search

Question: should search remain grouped by provider, emphasize one best match, or use one unified list?

Verdict: use one compact, ranked list. It fits the real station sidebar, keeps listen and save actions consistent, merges duplicate directory entries, and treats provider names as provenance rather than navigation.

Radio Garden candidates must resolve directly and pass the browser-playability checks before they appear.

Past shows of the curated stations are in the same list. They answer last, about two seconds after Bandcamp, so the first row is kept for the show that somebody may have named, and nothing moves when it arrives.

A list (a show, an album, a user, a playlist) opens in place of the results, whether it was found or pasted: one of it loads, or all of it. Everything that isn't an album or a set is known by its pages (`page:<url>`), and asked for its address only when it plays.
