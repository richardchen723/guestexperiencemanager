---
name: "Cotton Candy · Owner sales"
description: "A manager’s view of owner decisions, follow-ups and the open pipeline."
colors:
  action: "#3054bd"
  action-hover: "#24429a"
  link: "#3052ba"
  focus: "#4671dc"
  filter: "#284cb6"
  filter-wash: "#eaf0ff"
  overdue: "#aa3528"
  pricing: "#68469f"
  waiting: "#2d50ad"
  contacted: "#4364d4"
  qualified: "#188a7b"
  ink: "#18243b"
  muted: "#52627b"
  paper: "#ffffff"
  edge: "#dce3ed"
  row-line: "#e5eaf2"
  open-row: "#f6f9ff"
typography:
  title:
    fontFamily: 'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  section:
    fontFamily: 'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "17px"
    fontWeight: 680
    lineHeight: 1.35
    letterSpacing: "-0.025em"
  body:
    fontFamily: 'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  subject:
    fontFamily: 'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "14px"
    fontWeight: 630
    lineHeight: 1.45
  action:
    fontFamily: 'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.4
  deadline:
    fontFamily: 'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "12px"
    fontWeight: 650
    lineHeight: 1.45
rounded:
  track: "3px"
  field: "7px"
  button: "8px"
  panel: "13px"
  dialog: "14px"
spacing:
  stack: "4px"
  icon-gap: "7px"
  column: "12px"
  row: "17px"
  gutter: "20px"
  ws-side: "21px"
components:
  new-lead:
    backgroundColor: "{colors.action}"
    textColor: "{colors.paper}"
    typography: "{typography.action}"
    rounded: "{rounded.button}"
    padding: "9px 14px"
  new-lead-hover:
    backgroundColor: "{colors.action-hover}"
  sales-agent:
    backgroundColor: "{colors.paper}"
    textColor: "#304a88"
    typography: "{typography.action}"
    rounded: "{rounded.button}"
    padding: "9px 14px"
  view-tab:
    textColor: "{colors.muted}"
    padding: "10px 2px"
  person-select:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "6px 9px"
  filter-selected:
    backgroundColor: "{colors.filter-wash}"
    textColor: "{colors.filter}"
    rounded: "{rounded.field}"
    padding: "6px 10px"
  agenda-row:
    textColor: "{colors.ink}"
    padding: "17px 21px"
  agenda-row-open:
    backgroundColor: "{colors.open-row}"
  pipeline:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.panel}"
    padding: "0 21px 12px"
  team-row:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    padding: "9px 0"
---

# Design System: Cotton Candy · Owner sales

## Overview

**Creative North Star: "Hospitality shift handover"**

The next manager should be able to read down a single column and see which decisions are waiting, when a follow-up is due and who owns it. A short line under each subject gives the reason. Opening the row reveals the history and the next action in place.

These patterns apply to `#sales-app` in the Cotton Candy web shell. The shell supplies the surrounding navigation, canvas and font stack. Within Owner sales, thin rules group the work, and the right column gives managers a way to check the pipeline and filter by teammate.

**Key Characteristics:**

- White panels with one rule between adjacent actions.
- Deadlines and responsible names kept together.
- Text labels beside color cues and exact counts beside bars.

## Colors

Dark ink carries the work. Blue marks available actions, and small areas of color distinguish the reasons for review.

### Primary

- **Action blue** fills New lead and deepens on hover. Links use a nearby blue, stored under the inherited CSS name `--s-green`.
- **Filter blue** on a pale wash identifies a pressed filter. A separate blue outline marks keyboard focus.

### Secondary

- **Overdue red** marks late work, nonzero late counts and destructive confirmations.
- **Pricing violet** identifies an estimate awaiting review. **Waiting blue** marks the age of an unanswered message.
- **Contacted blue** and **Qualified teal** distinguish stage bars. New uses a muted blue-gray fill.

### Neutral

- **Ink** carries subjects and counts. **Muted slate** carries names, context and supporting labels.
- **Paper** sits inside a cool gray edge. A lighter rule separates rows. A faint blue wash connects an open summary to its details.

**The Status Label Rule.** Keep the words “Overdue”, “Waiting” or “Pricing review” visible with their color cues so the row still makes sense without color.

## Typography

Owner sales inherits the shell’s Inter-first sans serif stack. The title and section headings use tight tracking. Body copy, controls and deadlines share the same family and use tabular figures.

### Hierarchy

- The workspace title steps down to 23px at a workspace width of 645px and 20px at 365px.
- Section headings sit above lists. Within each list the subject gains weight while its supporting line drops to 12.5px.
- The deadline is heavier than the name below it. The open-lead total (27px) anchors the stage counts (14px).

## Layout

The workspace is centered with a 1600px maximum width. Today places the date and configured sales time zone above the content. The action list takes the remaining space beside a 32% rail with a 282px minimum. The columns have a 20px gap. Vertically stacked panels sit 17px apart.

Size the overview against the workspace container. At 940px the rail narrows to 274px and panel insets shrink to 16px. At 800px the pipeline count becomes a disclosure above the list. It opens the pipeline and team panels side by side. At 645px those panels stack, and each deadline moves under its subject alongside the assignee. At 485px view tabs have a minimum height of 44px. At 365px the header actions keep their labels and lose their icons.

## Elevation & Depth

Lists, panels and buttons sit flat. A shared background tint marks hovered and expanded rows. The native editing dialog uses the workspace’s raised surface (`0 24px 90px #142d2533`) over a dimmed backdrop with 2px blur.

## Shapes

Panels have gently rounded edges and a 1px border. Keep interior rows square where they meet. Rounded fields and buttons fit into the header. Circular action icons (34px, or 29px on small screens) and teammate initials (26px) serve different roles. The stage tracks are 8px high with softly rounded ends.

## Components

**Header actions and views.** Pair the filled New lead button with the outlined Sales agent link when available. Mark the current view with a blue 2px underline and `aria-current="page"`. Settings sits at the far edge when permitted.

**Filters and fields.** A native person selector shares the list heading. Counted buttons below it wrap as needed and expose selection through `aria-pressed`. Use a 3px focus outline with 1px offset, inset on view tabs. Disabled buttons retain their shape at 55% opacity. Form errors appear in a tinted alert above the footer.

**Needs attention.** A native disclosure combines the icon, subject and context, timing and assignee, then a chevron. Open it to show the lead salesperson separately from the task assignee. Keep task controls and record links with their evidence. An empty filter offers Show all actions. An empty queue offers See upcoming tasks.

**Open pipeline.** Each stage is a button with a label, proportional bar, count and chevron. Divide the stage count by all open leads. Leave empty tracks visible at zero. The chevron turns when a work item opens, and stage fills grow from the left. Both movements stop under reduced motion.

**Team workload.** Use a named row with right-aligned Actions and Late columns. Selecting a person filters the work list. Keep Management and Unassigned explicit when they have work.

## Do's and Don'ts

### Do:

- **Do** keep the due label and responsible person together when a row wraps.
- **Do** show a numeric count beside each pipeline bar, including zero.
- **Do** identify the configured sales time zone beside the date.

### Don't:

- **Don't** add pending inquiries to the open-lead count.
- **Don't** use a lead’s salesperson as a substitute for the task assignee.
- **Don't** apply the dialog shadow to list rows or pipeline panels.
