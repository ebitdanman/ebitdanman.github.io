# Golf ledger data

The page (`../index.html` + `../app.js`) is built entirely from these files.
Edit the JSON, commit, push. Counts, totals, ranks, and the architects section
are all computed — never type a number that can be derived.

Preview locally (the page loads JSON, so opening the file directly won't work):

```
cd golf-ledger && python3 -m http.server 8000   # then open http://localhost:8000
```

## courses.json — Played tab

```jsonc
{
  "tiers": [ { "id": "special", "title": "Special", "description": "…" } ],   // display order
  "courses": [
    {
      "id": "cypress-point-club",          // unique slug
      "name": "Cypress Point Club",
      "short_name": "Cypress Point",       // optional; used in the architects list
      "tier": "special",                   // a tiers[].id
      "location": "Pebble Beach, CA",
      "country": "United States",          // drives the Countries stat
      "details": "Alister MacKenzie & Robert Hunter 1928",  // free text after the location; optional
      "architects": ["Alister MacKenzie"], // drives Architects of Record; [] if unattributed
      "current_top100": true,              // shows ★ and counts toward "Currently Top 100"
      "price": { "amount": "$150", "note": "guest fee" },   // or null; amount is display text (C$, etc.)
      "note": "…",
      "tags": [ { "kind": "top100", "label": "Top 3 America" } ],
      "ghin_course_names": ["Cypress Point Club"],   // exact GHIN course name(s); pulls scores from ghin.json
      "images": [ { "src": "images/courses/cypress-16.webp", "alt": "16th hole", "caption": "The 16th", "credit": "Dan Li" } ]
    }
  ]
}
```

- **Rank** is the course's position in the list within its tier, in tier order. To rerank, move the entry.
- **Tag kinds:** `top100`, `private`, `formerly`, `international`, `major` (counts toward "Major Host"), `9hole`.
- **Scores:** every GHIN round whose course name is in `ghin_course_names` is shown on the card, newest
  first, with its date. One round shows as a single score with tees and differential; more show a grid
  with round count, best, and average. Best/average use full 18-hole rounds (or 9-hole rounds for a
  9-hole course); partial rounds are marked like "61 12h" and never count. `sync_ghin.py` lists any
  GHIN course that isn't linked yet.
- **Images:** put files in `images/courses/`. Only `src` is required; `alt` defaults to the course name,
  `caption`/`credit` are optional. One image shows as a single photo under the note; two or more become
  a swipeable strip with a "1 / 3" counter. Photos are cropped to 3:2, so landscape shots work best.

## wishlist.json — Wish List tab

```jsonc
[
  {
    "id": "brora-golf-club",
    "name": "Brora Golf Club",
    "location": "Brora, Sutherland, Scotland",
    "country": "Scotland",
    "details": "James Braid 1924",
    "why": "…",
    "facts": [ { "label": "Fees", "html": "£180 … <a href=\"…\" target=\"_blank\" rel=\"noopener\">site</a>" } ],
    "added": "2026-10-22",                         // shown as the last fact, "Oct 22, 2026"
    "added_via": "a LinksGems Instagram post",     // optional → ", from a LinksGems Instagram post"
    "tags": [ { "kind": "international", "label": "Scotland" } ],
    "images": [ { "src": "images/courses/brora.webp", "credit": "…" } ]   // banner across the top of the card (16:9); 2+ swipe
  }
]
```

`facts[].html` is inserted as HTML (for links); everything else is plain text.
When you play a wish-list course, move it to `courses.json` — the shared fields
(`name`, `location`, `country`, `details`, `tags`, `images`) carry over as-is.

## lessons.json — Golf Lessons tab

```jsonc
[ { "title": "…", "why": "…", "where": "Corica South, Blue tees", "date": "2026-11-28" } ]
```

Sorted newest first by `date` automatically.

## inventory.json — Inventory tab

```jsonc
{
  "categories": [ { "id": "clubs", "title": "Clubs" } ],   // display order
  "items": [
    {
      "name": "Callaway Rogue Driver",
      "category": "clubs",
      "detail": "10.5 deg, Regular graphite, Left Hand",
      "store": "eBay (seller: globalgolf)",   // or null
      "date": "2023-01-07",
      "price": 129.99,                         // unit price, before tax
      "qty": 1,                                // "× 2" shown when > 1; totals use price × qty
      "status": "active",                      // "active" | "inactive" | null (no badge)
      "image": "images/callaway-rogue-driver-105-lh.webp"   // or null → "No photo"
    }
  ]
}
```

A category with any `status` set shows the "Active items | total items" subtotal.

## extra_rounds.json

Rounds that aren't in GHIN (e.g. never posted). They show on course cards, in the Handicap tab's
rounds table, and as chart dots, but never affect the index, the "next round" estimate, or
"Rounds posted".

```jsonc
[ { "date_played": "2025-12-13", "course": "raven-sandestin",   // a courses.json id
    "tee_name": "Silver B", "score": 101, "holes_played": 18,
    "course_rating": 70.0, "slope_rating": 131, "differential": 26.7 } ]
```

If you later post one of these to GHIN, delete it here so it isn't shown twice.

## ghin.json

Generated by `scripts/sync_ghin.py` — don't edit by hand. Feeds the scores on Played cards and the
Handicap tab. Per round, `used` (counts toward the current index), `hi_at_play` (index on the day played)
and `hcp_differential` (18-hole differential, 9-hole/partial rounds scaled up) come straight from GHIN.
Run the sync, then commit `ghin.json` to update the site.
