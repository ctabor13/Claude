# Efficiency plan: fewer taps, more done on one screen

Goal: the common jobs take fewer taps and fewer screen changes, and the time saved goes into motion that makes the
faster way feel good (things fly to where they went, springy confirmations, satisfying swipes). Motion follows the
Animations setting (`useReduceMotion()`): with reduced motion, things land without flying.

How to read the counts: a "tap" is a tap, swipe or long-press. "Screens" counts full screens pushed plus sheets opened.
Counts start from where you would naturally be (usually the Recipes tab) and include going back.

Sizes: S = a few hours, M = about a day, L = several days.

## The patterns we use everywhere

These are the same few tools, used the same way on every screen, so learning one teaches the rest.

- **Long-press starts select mode.** Recipes (library and inside a cookbook), planned meals and shopping items. The
  bar at the bottom shows how many, All/None, and what you can do with all of them at once. Back, Escape or the X ends it.
- **One undo instead of a confirm.** Anything that can be undone happens at once with an Undo toast. Confirm dialogs
  stay only where an undo is not possible (discarding typed edits, blocking someone).
- **Swipe a row** for its two most common actions (right = the good thing, left = remove).
- **Share from where you are.** Recipes, several recipes, a cookbook, the week's plan and the list can all be sent to
  a friend in the app or shared as text to other apps.
- **Things fly to where they went.** Adding to the list, the plan or a cookbook sends little copies of the recipe photos
  to that tab, which catches them with a pop.
- **Big screens get keys.** Escape goes back or closes, `/` searches, Ctrl/Cmd+A selects all in select mode, Delete
  removes the selection (with Undo).

## Task by task

### 1. Add a recipe to the plan

| | Taps | Screens |
|---|---|---|
| Today, from Recipes | 4 to 6 (open recipe, Plan, day, meal, Add, back) | 1 screen + 1 sheet |
| Today, from the Plan tab | 2 (Add on the day, pick the recipe) | 1 sheet |
| Proposed, from Recipes | 3 (long-press card, Plan, Plan) | 1 sheet |

- Long-press a card, then **Plan** in the selection bar (already there, made more visible by the shared select pattern).
- The planned toast gets **Undo** and **View**. The photo flies to the Plan tab.
- Saves 1 to 3 taps and the trip into the recipe. **High, S** (mostly motion and toasts).

### 2. Add a recipe (or the week) to the shopping list

| | Taps | Screens |
|---|---|---|
| Today, one recipe | 4 (open, Shop, Add items, back) | 1 screen + 1 sheet |
| Today, one planned meal | 4 (open meal, Shop, Add, back) | 1 screen + 1 sheet |
| Proposed, one recipe | 2 (long-press card, List) | none |
| Proposed, one planned meal | 1 (swipe the meal right) | none |

- **Swipe a planned meal right** to add its ingredients at that meal's servings. **High, S.**
- Every "added to your list" toast gets **Undo** (only that change is taken back; items ticked since stay ticked).
  Today "Shop for this week" a second time just asks "Add again". **High, S.**
- The recipe photos fly into the List tab and its count pops. **High, S.**

### 3. File recipes into cookbooks

| | Taps | Screens |
|---|---|---|
| Today, one recipe | 5 (open, Save, cookbook, close, back) | 1 screen + 1 sheet |
| Today, move 5 recipes from one cookbook to another | about 30 (6 per recipe) | 5 screens + 5 sheets |
| Proposed, one recipe | 3 (long-press, Cookbook, pick) | 1 sheet |
| Proposed, move 5 recipes | 7 (long-press, 4 taps, Move, pick) | 1 sheet |

- **Select inside a cookbook**: long-press a recipe there. Actions: Move (to another cookbook), Remove from this
  cookbook (Undo), Plan, List, Share, Delete. **High, M.**
- Photos fly to the Cookbooks tab when filed from the library. **High, S.**
- Later: on a big screen, drag a card onto a cookbook chip. **Low, M.**

### 4. Check off and clear the shopping list

| | Taps | Screens |
|---|---|---|
| Today, tick an item | 1 (tap or swipe right) | none |
| Today, clear ticked | 1 (Clear) with Undo | none |
| Today, delete 6 items | 6 swipes | none |
| Today, send a few items to someone | not possible (only the whole list) | |
| Proposed, delete 6 items | 7 (long-press, 5 taps, Delete) | none |

- **Select on the list**: long-press an item, tap others, then Got them, Put back, Delete (Undo) or Share just those.
  **Medium, M.**
- Tick a whole aisle at once: hold the aisle's heading to select all of it, then Got it. **Low, S.**
- Change an item's amount without retyping it (tap its amount to edit it). **Low, M.**
- Already good: tap or swipe to tick, Clear with Undo, Clear all with Undo, share the whole list.

### 5. Plan a week

| | Taps | Screens |
|---|---|---|
| Today, 7 dinners from the Plan tab | 14 (Add + pick, 7 times) | 7 sheets |
| Today, 7 dinners from Recipes (select mode) | 9 | 1 sheet |
| Proposed, 7 dinners from the Plan tab | 9 (Add, tick 7, Plan 7) | 1 sheet |
| Today, move a meal to another day | 3 + searching (remove, Add, find it again) | 1 sheet |
| Proposed, move meals | 3 (long-press, Move, tap the day) | 1 sheet |

- **Pick several in the meal picker**: each recipe row has a tick. Tick a few and the button says "Plan 3 dinners
  from Tuesday"; they go one per day, skipping days that already have that meal. The rows fly into the day strip.
  **High, M.**
- **Select planned meals** (long-press): Remove (Undo), Shop (their ingredients), Move to another day, Share. **Medium, M.**
- "Repeat last week" on an empty week. **Medium, S.**
- "Shop for this week" gets Undo (see 2).

### 6. Cook from a recipe

| | Taps | Screens |
|---|---|---|
| Today, tonight's dinner | 1 (Start cooking on the Tonight card) | 1 screen |
| Today, any recipe | 2 (open, Start cooking) | 2 screens |

- Already short. On a big screen, Space or Enter turns the page (arrows already do), Escape closes. **Low, S.**
- Rating 4 or 5 stars on the last page could log it as cooked in the same tap. **Low, S.**

### 7. Edit a recipe

| | Taps | Screens |
|---|---|---|
| Today | 4 (open, More, Edit, Save) + back | 2 screens + 1 sheet |
| Proposed on a big screen | 3 (open, Edit in the top bar, Save) | 2 screens |

- Edit button in the recipe's top bar on big screens; E key. **Low, S.**
- "Discard changes?" stays a confirm: there is nothing to undo to.

### 8. Share a recipe, or several, with a friend or out of the app

| | Taps | Screens |
|---|---|---|
| Today, one recipe to a friend | 5 (open, Share, friend, Send, back) | 1 screen + 1 sheet |
| Today, 4 recipes to a friend | 20 | 4 screens + 4 sheets |
| Proposed, 4 recipes to a friend | 6 (long-press, 3 taps, Share, friend, Send) | 1 sheet |
| Proposed, 4 recipes to another app | 6 (long-press, 3 taps, Share, Other apps) | 1 sheet |

- **Share in the selection bar** (library and cookbooks): one sheet to send them all to one or more friends, or share
  them as one text (titles, ingredients, steps, links). **High, M.**

### 9. Share a cookbook, the plan or the shopping list

| | Today | Proposed |
|---|---|---|
| A cookbook | not possible | Share on the cookbook page and in its long-press menu: 2 to 3 taps. **High, S.** |
| The week's plan | not possible | Share in the Plan header: the week's menu as text, day by day. 2 taps. **High, S.** |
| The shopping list | 2 (More, Share list) | Same, plus share only the selected items (see 4). |

### 10. Find a recipe

| | Taps | Screens |
|---|---|---|
| Today | 1 (search) + typing + 1 (open) | 1 screen |

- Already good: search covers titles, ingredients and tags, and cookbooks have their own search.
- Big screens: `/` jumps to the search box, Escape clears and leaves it. **Medium, S.**

### 11. Friends and messages

- Most of this belongs to the friend profile work running in parallel (see below).
- Recipes shared with you: "Save all" or select several to save at once in Inbox > Shared. **Medium, S.**
- Swipe a chat left to mark it read. **Low, S.**

## Delete without the "Are you sure?"

| | Today | Proposed |
|---|---|---|
| Delete a cookbook | 3 (More, Delete, confirm) | 2 (More, Delete) with Undo. **High, S.** |
| Delete a recipe, plan entry, list item | Undo already | Same |
| Discard editor changes, block someone | Confirm | Keep the confirm |

## Belongs to the work running in parallel

Not built here; noted for whoever picks them up.

- **Friend profile pages** (new profile screen, Inbox Friends tab, "send recipes to a friend from their profile" picker):
  - The batch share sheet built here (several recipes to several friends) and their profile picker should share one
    "send these recipes" helper. Whoever merges second should fold one into the other.
  - Send a recipe from inside a chat (a + in the composer opening their recipe picker).
- **Finding a recipe photo on the web** (no-photo hero, Editor photo picker):
  - From select mode, "Find photos" for every selected recipe that has none.
- **Web import** (Import screen, AddSheet link flow, importRecipe):
  - Paste several links at once and import them in one go.
  - "Save and plan" or "Save to cookbook" right on the import review, so a new recipe is filed in the same step.

## Build order

High (this round): select inside cookbooks, Share in the selection bar, share a cookbook, share the week's plan,
swipe a meal to the list, Undo on every "added to list", pick several in the meal picker, cookbook delete with Undo,
things flying to their tab, Escape and keys on big screens.

Medium (as time allows): select on the shopping list, select planned meals (move, shop, remove), repeat last week,
save several shared recipes, `/` to search.

Low (later): tick a whole aisle, edit an item's amount, drag cards onto cookbooks, cook-mode keys, rating logs a cook,
Edit in the recipe top bar.

## Status (end of this round)

Built: everything under High and Medium, plus two of the Low items (tick a whole aisle, by holding its heading in select
mode; Space and Enter in cook mode).

Left for later: edit an item's amount, drag cards onto cookbooks, rating logs a cook, Edit in the recipe top bar, swipe a
chat to mark it read, and the items noted above for the parallel work (friend profiles, web photos, web import).
