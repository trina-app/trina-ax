---
title: Team skills
description: Turn how your team works into reusable SKILL.md instructions, governed by the same folder permissions as files.
---

A skill is a reusable procedure in a `SKILL.md` file. It tells the AI how your team does a task. It does not train the model and never grants extra access.

Think of it as a recipe card kept in a shared folder: "how we write a weekly report", "how we answer a price question".
Anyone whose AI can read the folder gets the same recipe, so everyone's answers follow the same steps.

## Suggest a skill to the team

Members can't add team skills directly, but they can suggest one. A skill manager decides.

1. Under an AI answer you liked, point at the answer and press the bookmark button **Suggest as skill** (the name shows
   when you point at it). For a file in your own folder, choose **⋯** › **Suggest as skill** on its row in **Drive**.
2. The **Suggest as a team skill** window opens. Check **Skill name** (it becomes `/name` in chat), the
   **Description (one sentence)** and the **Steps**, and pick the **Folder** it should go in.
3. Press **Suggest**.

A message says "Skill suggested. You will hear when it is reviewed." It waits in **Team skills › My suggestions**, and
a skill manager sees it under **To review**. Once they register it, everyone's AI can use it.

## Use a skill

- In a chat, type `/` and pick a skill, or write `/skill-name` in your message.
- The AI can also find and load a skill by itself when it fits the request.
- **Team skills**, a row near the top of your Trina list (on a phone, in the **☰** menu of the **Trina** tab), lists the skills you can use.

![Typing / in the message box lists the team skills you can use](../images/skills/slash-menu.webp "Team skills in the message box")

![The Team skills page: tabs for available skills, To review and My suggestions, and the team's skills with what each one does](../images/skills/team-skills.webp "Team skills")

## Recommended skills

Eight ready-made skills ship with the product. Nothing adds them by itself: each goes in only when someone presses a button that names it. The text goes in in the team's language: the four office skills (Meeting notes, Reports & announcements, Customer replies, Contract review) in Korean, English, Japanese, Chinese, Spanish or Indonesian; Natural writing and the three skills made from the company profile in Korean or English (other languages get the English text). Each person sees the skills' names in their own language.

| Folder | Skill | What it does | In the setup step |
|---|---|---|---|
| `skills/work/` | Meeting notes (`/meeting-notes`) | Turns meeting notes or a transcript into decisions and to-dos with owners and due dates | Checked |
| `skills/work/` | Reports & announcements (`/team-report`) | Writes weekly reports, team notices and incident reports in a clean company format | Checked |
| `skills/work/` | Customer replies (`/customer-reply`) | Drafts polite replies to customer questions and complaints | Checked |
| `skills/work/` | Contract review (`/contract-review`) | Points out risky clauses, missing items and questions to ask in a contract (not legal advice) | Offered, unchecked |
| `skills/work/` | Natural writing (`/humanizer`) | Rewrites text that reads as AI-written so a person seems to have written it | Checked |
| `skills/general/` | Company slide deck (`/intro-deck`) | Makes a 6–10 slide company slide deck from the company intro | Offered, unchecked |
| `skills/general/` | Promo cards (`/card-news`) | Makes 5 square promo cards from the company intro | Not shown: **Available skills** only |
| `skills/general/` | Promo video (`/promo-video`) | Makes an 18-second vertical video from the company intro | Not shown: **Available skills** only |

- **In the setup step Choose the skills your team will use**, the owner sees six of them in the order above, each with its one line and **Example**, leaving out any the team already has. Meeting notes, Reports & announcements, Customer replies and Natural writing come checked; Contract review and Company slide deck start unchecked. The button says what goes in: one skill by its name (**Add Meeting notes**), more by their number (**Add 4 skills**). Nothing goes in until you press it, and **Do this later** adds nothing. Opening the step again after it is done checks nothing.
- **On Available skills**, owners and admins see one folded line under the list, **Skills prepared by Trina AX · N more**, with the ready-made skills the team does not have yet (Promo cards and Promo video are added here). Open it, tick what you want (nothing is ticked first) and press **Add to the team**. The line is hidden while you search and gone when the team has them all. A skill that ships in a later version only raises the count: there is no notice.
- **Example** shows what the skill makes for an invented company and where the skill comes from. The four office skills have an example in each of the six languages, each for a local invented company (Example Coffee in English); Company slide deck shows the invented company Soopteum in the team's language; Natural writing, Promo cards and Promo video show Example Coffee in Korean or English.

They are your team's own files: skill managers can edit, move or delete them. Adding again only adds what is missing; a skill you edited is never replaced, and one whose name another team skill already uses is skipped. A skill you deleted comes back only when someone adds it again by name.

**Natural writing** rewrites text that reads as AI-written so it sounds like a person wrote it, without changing any fact. The Korean version was written by the company and knows Korean genres (blog, Shorts titles, Instagram, proposals, notices); the English one is adapted from Siqi Chen's open-source "humanizer" skill (MIT License, its notice is inside the skill).

Only skills with a known origin ship. Company slide deck, Promo cards and Promo video were made by the Trina AX team. The four office skills are rewritten from Anthropic's open-source skills under the Apache-2.0 License: Reports & announcements from internal-comms (anthropics/skills), Meeting notes, Customer replies and Contract review from knowledge-work-plugins. Each one's SKILL.md ends with its credits. Earlier versions also added skills for meeting tasks, document briefs, marketing, everyday work and Korean HR documents; teams that have them keep them as their own files.

## Where skills live

| Location | Who sees it |
|---|---|
| `skills/<name>/SKILL.md` | Everyone who can read `skills/` (usually the whole team) |
| `skills/<folder>/<name>/SKILL.md` | Only people who can read that folder, for example `skills/finance/` |
| `groups/<group>/skills/<name>/SKILL.md` | Only the members of that group. Not the owner or admins outside it. |
| `projects/<project>/skills/<name>/SKILL.md` | Only in that project's chats, for the people who can read the project's folder. |
| `users/<you>/skills/<name>/SKILL.md` | Only you. Not even the owner or admins. |

When two skills share a name, the closest one wins, for you only: your personal skill, then your group's, then the team's, then the project's. A project skill only adds new names. If two of your groups have a skill with the same name, both are listed with their folder, and `/name` uses the one of the group whose name comes first.

## Group skills

Every group has its own skills in its folder: `groups/<group>/skills/`, next to the group's files. Only the members of the group see and use them: in **Team skills** (one section per group, under the group's name), in the `/` menu (marked with the group's name) and in what the AI knows. The owner and admins do not get a group's skills unless they are in the group.

- Any member of the group can add or change its skills, like the group's other files. The AI asks you on a card before it saves one there, like for team skills, and every change is recorded with the group's name.
- A member can suggest a skill to their group (**Suggest as skill**, then the group's folder); the group's members review it.
- Renaming a group keeps its folder; the section in **Team skills** shows the new name at once. Deleting a group removes its skills from its members' lists.

A group skill is written by the group's members, not by the team's skill managers: what one member saves there, every member's AI follows.

## Project skills

A team project in `projects/<project>/` can have skills of its own in its `skills/` folder, one folder with a `SKILL.md` per skill. The AI uses them only in that project's chats (yours, shared ones and scheduled tasks in the project), never in conversations or your other chats. **Team skills** shows a section per project, **From the project <project>**, and the `/` menu marks them inside the project.

- Whoever can write the project's folder can add or change them. The AI saves them without a card, like any file of the project (the file's history keeps the version before), unless other people's words are in the chat; every change is recorded with the project's name.
- A project skill only adds new names. A name the team, a group or you already use is marked **Same name: the whole team** on the page, and the AI's card offers another name instead of saving one that would never run.
- To move a skill between the team, a group, a project and your own skills, use **Move** in the skill's menu: it shows who gains and who loses it at each level, and the whole text before more people get it. You can also ask the AI in a project chat; it only moves a skill where fewer people get it, after a card that lists every file.

## Write a skill

:::steps
#### Make the folder
Skill managers only. In **Drive**, open **Team skills** and press **New folder** in the toolbar, type the
skill's name and press **Create**: this makes `skills/<name>/`. The name uses lowercase letters (in any language), digits and single hyphens, with no spaces, dots or capitals, and matches the folder name.

#### Write SKILL.md
Start with a header, then the procedure.
```markdown
---
name: meeting-summary
description: Summarize permitted meeting notes into decisions, actions and open questions.
---

# Inputs
Ask for the source paths before reading.

# Procedure and output
Return decisions, an action table and open questions. Cite the source paths.
```

#### Check it loads
**Team skills** shows a clear reason when a skill cannot load. Fix the header and try again.
:::

[Read the full SKILL.md format](../agents/skills-format.md).

## Bring your skills from Claude Code or Codex

Owners and admins can bring the skills they already use to the team with **Bring my skills** under the list on **Available skills**, or from a proposal link. The setup steps offer only the ready-made skills. On a phone the page says this is done on a computer.

| From | Pick or drop | What is read |
|---|---|---|
| Claude Code | `~/.claude` (or a project's `.claude`) | `skills/`, `commands/*.md`, `CLAUDE.md` |
| Codex | `~/.codex`, and `~/.agents` for current personal skills | `skills/` (never `.system`), `prompts/*.md`, `AGENTS.md`, the remote servers in `config.toml` |

Or, once Claude Code or Codex is connected to the team ([the MCP connector](../agents/mcp-connector.md)), paste one line into it and it sends a proposal.

- Nothing else in those folders is opened. A skill that holds a key or token never leaves your computer; only its name is listed.
- The server checks every skill again and suggests the ones the whole team can use. If that check takes longer than 30 seconds, the list shows with nothing ticked and you pick yourself. Nothing reaches the team before you press the button that adds it.
- The rule file becomes one team rule. Remote MCP servers become connection templates without keys: each member connects with their own.
- A skill with the same name as a team skill is merged in a chat that can only read the two and save the team skill, after you confirm.
- **To one of your groups instead.** On the proposal's page, **Share with** picks the whole team (the default) or one of your groups; Claude Code and Codex can name the group too. A proposal to a group adds skills only (no team rule, no connections) and never changes a team skill: a skill named like one of the group's is merged into it or kept beside it, and one named like a team skill becomes the group's own copy. The group's members see it under **Team skills › Review** (only what goes to the group) and any of them can add it to the group.

## Who can change skills

**Skill managers** change team skills: the owner, admins, and the people or groups an admin adds. Underneath, that is simply write access to `skills/` or a folder in it.

The owner and admins see who that is under the **Team skills** heading: "Who can edit: the owner and admins, Sales: 3 people, Alex [Change]". The list is what Folder permissions says for `skills/`, so it includes people who can edit through a group, an everyone rule or a rule on the whole team folder. Folders inside it with write rules of their own (for a person, a group or everyone) are counted at the end ("2 folders have write rules of their own"). **Change** opens one window:

- It lists the owner and admins (always) and every person and group with their own write rule on `skills/`, with the folder when the rule is on a subfolder such as `skills/finance/`. **Remove** takes that rule away after a confirm; it says so when another rule still lets the person edit (a group's, everyone's, or their own rule on `skills/`).
- **Add a person or group** finds one by name. Read the warning, then **Turn on**: they can edit all of `skills/`.
- To hand over one folder only, follow **To hand over one folder, use Folder permissions** and give write access on that folder there.

Members and other skill managers do not see the line.

- Members can **suggest** a personal skill to the team. A skill manager of the target folder reviews it.
- What waits for you shows as a number on **Team skills** in the Trina list (and in the phone's menu), like unread messages on a chat. **To review** lists only what still waits; what you registered or turned down is under **Reviewed** at the bottom of that tab.
- Every change to `skills/` is recorded, and the owner and admins get a notice with a link to the version history.
- A group's skills are changed by the group's members (see [Group skills](#group-skills)); their changes are recorded and announced the same way.

## Members bring their own skills

Members use **Bring my skills** under the list on **Available skills** (on a computer), or the one line under the answer after a first good result, which asks whether they want to bring the skills or files they use to the team too. Both open one sheet:

- The member picks or drops their `.claude`, `.codex` or `.agents` folder, read the same way as above. A skill that holds a key never leaves their computer.
- Nothing is ticked first. They tick up to 10 skills and send them as suggestions; up to 20 of their suggestions can wait at a time. Rule files and MCP servers are not sent.
- The server checks every skill again (keys, scripts, size, names, paths on their computer) and keeps it outside the team files. No AI judges it.
- When they can write the team folder, the sheet also links to it for files. On a phone the line offers only that folder, and nothing when they cannot write one.

The owner and admins get one notice in **Activity** per send ("Mina wants to bring 2 skills to the team"), which opens **Review**, grouped by person. Only the owner and admins see and approve such a skill: it is saved as `skills/<folder name>/` with its files, the member hears it, and the skill shows "Suggested by Mina" in the list. Approving never changes the skill the invite opens or the 7-day goal names. The line can be closed for good with ✕.

## Starter skills

The repository has six starter skills with fictional inputs: weekly report, sales follow-up, brand brief, expense review, new-hire guide and meeting summary. [See the examples](../../../examples/README.md).
