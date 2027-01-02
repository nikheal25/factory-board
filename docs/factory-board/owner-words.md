# Owner's words

These are Nick's own statements about this project, in the order he made them (29 December 2026 to 2 January 2027). Only spelling and grammar have been cleaned. Nothing has been added to his words. The lines that say when he said something, or what he was asked or told before it, are the session's notes. A longer note of the session says so itself.

**This file is the authority.** It outranks `spec.md`, every ticket and the POC. If anything conflicts with it, this file wins. If something is not written here, it is not a requirement.

## 1. The idea

- "I generally have a lot of Claude, Cursor and other sessions running on my computer, and all of them are productive. Now I need to achieve hyper productivity. Hyper productivity means we achieve the results of orchestration using this setup."
- "There is a lot of talk about the agent factory. The idea is you do something once, then you capture the process and keep doing it again and again. A lot of agent factories are just workflows, and the workflows run forever. I am fine with that. But I want to come up with a new concept. Workflows are very deterministic by nature and may not fulfil it. I want something different, where I work with different types of AI harnesses, and all of them come under this process."
- "The app will be used just like Excalidraw or something like that. Each single box is an agent session, just like the session we are having here. Each session may have one prompt, like 'do code XYZ'. There will be some inputs, and once coding is done, it needs to hand off to the next agent in line. For the next agent we can already define a new session where it will do validations and things like that. The whole thing is captured on a canvas. It is canvas driven."
- "Each session can start, and the user can click on them and work in those sessions if needed. At the same time, at the top level, this orchestration is done. The orchestration will be so lightweight that it will be super scalable, and we can keep using the same footprint."
- "For example, how I make a pull request: I make code changes, then another session does validation, then another session makes the actual pull request. There is some human in the loop where I am required. All those things that are repeated, that people do a lot, can be represented like this."
- "The goal is important. This will be a lightweight app and concept."
- "No new development needed. We either use Claude Code plugins with mods, or fork T3 Code, or make a plugin for Pi Roam."
- "I also want this to run for Claude Code if possible."

## 2. The drawing

One canvas with three sub-canvases.

- Sub-canvas titled "GitHub vulnerabilities canvas" (yellow): a box "daily check dependabot / or some other bots message for vulnerabilities", an arrow to a diamond "Vuln present", an arrow to a box "Fix and make a PR".
- A second sub-canvas (yellow): a box "Agent one: prompt && Skill, location, agent", an arrow labelled "Handoff (carry check here, or return an error)", to an empty box.
- A third sub-canvas (pink): the same two boxes. An arrow labelled "subscriber, expose" enters this sub-canvas from outside.

About the word on the arrow: "Handoff is nothing. It is just a word I used."

## 3. Host

- "T3 it is."
- "I have not used the [T3 Code] workflow yet. I do not know how it works. But we are closer to that workflow, so we can build on top. At the same time, we do not want to be constrained. I think we can expand that one if needed."
- "No idea what their workflow is. My goal: build the most solid and usable software factory."

## 4. How the board works

- "I want to define a canvas like that, and then I can use it at a different place or any repo. That is it. Once it is done it is done. It is just Claude or some session."
- "I want this single canvas to have many running workflows, i.e. many agents running in parallel. We can also create a new workflow if we need."
- "Each agent, i.e. box: once it finishes, I should be able to go into that chat and type something for that agent. E.g. the first box says 'analyse the code and create understanding.md'. Once that is done, I should be able to click on the box, that will take me to that chat, and I should be able to type a follow-up. That is the goal. Rather than having scattered chats, we will have them in our workflow."
- "Chats will be on the left-hand side where they are. But there will be a relation to the workflow. The workflow will launch them, and it will not be a static workflow."
- "Nothing is replacing anything."
- "Imagine this chat of ours. This can also be in one box of the workflow. You did not do a good job, so I had to come here and correct it and work more. Generally those chats are scattered; now we are bringing them into one place."
- "The workflow is like a template. I can use it for a different location. E.g. each time I start a new project, I can have a few boxes for setting up git and other stuff. I will use a skill to drive it."
- "We are coming up with a new concept. This will be a giant board. This will be a software factory for me. Agents running on the canvas, many in parallel, at different locations. Also, in real time, I will add more boxes or add more flows."
- "We are not creating a workflow. This is the new way of working with AI. Most of the tasks are repeated, e.g. creating proper CI/CD. I can have a couple of connected boxes for that."
- "It is one canvas, but it has 3 sub-canvases, if we can call them that. Each sub-canvas is getting a few things done."
- "All is live. Current live one. I can add more. Currently users keep switching between the chats. We will get away from that. We can just start a new chat from there as well: add a new box and start on it."
- "The tricky (or not so tricky) part is going to be the handoff: how one agent finishes and how it calls the next one in line. But we will leave it for now. It will come out in the solution as we go."
- "The canvas will be live. We should show as much info as possible there, e.g. when one session is running we should also show tokens etc. there at the side of the box. This is a software factory."
- When a box is clicked: "It will just take me to that exact chat. Not open on the side."

## 5. Corrections after the first POC

- "'Needs you' needs renaming." Side note he gave: in his harnesses and in T3, a chat shows as "needs you" when the agent finishes its turn or asks a question. "That is just a side note."
- "Approval should be renamed Human approval. This will be a T3 native tool."
- "For the yes/no decision boxes, you cannot just guess. It can be an LLM call or something that will be used for validation. That is the goal."
- "The prompt will not always be written like that. We can have variables in the prompt like ${} etc., but that is for the future. We want to get it running faster."
- "Why did you put 'agent' like Claude Code etc.? That is not what T3 is for. If it is working in T3 then it is T3. We can select models etc. there, but not other."
- "We can export sub-canvases and use them as well. E.g. if I start a new project, I can just take a sub-canvas for CI/CD and run it here. We need it to speed up the process."
- "The philosophy is not that I should keep building it, but use it and then make it part of the design naturally. Even an existing chat should be importable. E.g. I had a chat going on; I can drag and drop that here, and the starting message will become the prompt there. This way, even if I had a good session with AI, I can bring that here."
- "Think about other things like colours (setting a colour for a sub-canvas) etc."
- "The model can send a message back to the same node. When that happens, the response will go into the same chat of that node (which ran before). When one node finishes, the final response will be counted as OUTPUT."

## 6. Subscriber

- "I want to create a subscriber-like thing that will allow these sub-canvases to subscribe to events (like a new day, a new PR, etc.). That way they will keep running without me. This will be one of the biggest things for us. Each sub-canvas can be run manually, or by subscriber, or cron, etc."
- "We can look into the subscriber later as we go."

## 7. No invention

- After the POC added a pause after 3 rounds, a "Send it on" button and a wait-for-both-lines question: "Why are you inventing anything else? This is uninvited." "You are making things up. Do not overcomplicate it."
- "This board that we created is just a POC. When Claude Code implements it there, it will use some of the native features or do things differently. That is OK. What is not OK: making a new assumption or making new rules (like a max value, max iterations, etc.). No new requirement will be added there."
- "Do not make up a single thing."
- "Each and every word I told you here is gospel."

## 8. Quality and process

- "Most importantly, we want the strongest guardrails and quality standards. So have a ticket for that first. We need this properly done, i.e. from the branching to the comments in the code. All must have the highest standards."
- "Create a dev branch and we will work on that."
- "I will start Claude Code and ask it to finish the tickets one by one."
- "You should mention properly in the ticket what standards we want and what outcome we want."
- "Each ticket should have some outcome."
- "Put that into the docs folder, and create a tickets folder. Just put all in docs."
- "Never ever delete anything."

## 9. How to report to Nick

- "I will not read a word-salad message telling me what you have done. Only tell me if you have a blocker, or what the next step should be."
- "Keep your output brief. Not verbose."
- When asked for a status: "Tell me in 2 lines max if we are ready or not."
- He will not read ASCII diagrams. Use rendered visuals.

## 10. Branch change (30 December 2026, later the same day)

These words replace "Create a dev branch and we will work on that" in section 8.

- "All tickets need to make a PR to the main branch. We will not use dev or develop branch. That is it."
- "The dev branch you had before, we will forget about it. We will just merge to master. That is all."
- "Make sure main and dev are protected with GitHub."
- "Also do the CI/CD improvement for this one. No useless CI. This is part of your setup as well."

## 11. After the first Board (30 December 2026, evening)

Said after he opened the Board built by ticket 02.

- "Check the design that I provided. It has different types of node, like the start node etc. Where are they?"
- "There are no lines drawn from one box to another. I cannot click on the box and draw the line to the next. The box is just wrong."
- "Finish it all. Do it until all the features are there. You will make 0 decisions. As per the concept and design. We must use the underlying code of T3 and their standards."
- "Work on this same branch, same PR."
- "The sub-canvas is not just visual. It is a concept of its own. When I drop a box into it, it means it is part of that sub-canvas. That is it. It is not just for show."
- "Once you are done coding, use an Opus subagent to verify that." "Do actual testing. And let one subagent (Opus) work on one of the canvases."
- On testing in the UI: "0 mock data, 0 mocks allowed. If you must do a mock, then make sure that component says mock in the UI."

## 12. Other agents edit the Board

He named this "one super critical thing" and asked for it to be written into the ticket and here.

- "Our canvas will be edited and used by other agents as well, including you. So make sure it is editable from outer agents."
- "You do not need to bootleg for this feature. Ignore fine tuning etc. and focus on making it work. E.g. if I just ask another agent in the future to create a canvas, it should be able to create it. And we will also create a SKILL for that, so agents can use it."

## 13. The next two tickets (1 January 2027)

Said after tickets 02 and 03 were built and their pull request was open.

- "Update the tickets on what is done and what is not."
- "Next ticket will be testing and improvements. That is it."
- "Also have one ticket for documentation."

## 14. The skill of a Box (1 January 2027)

Said after he used the dialog that adds a Box. These words replace "a skill" in the list of what a Box has.

- "What is the point of having a skill as a separate thing? The user can just type the skill there as well."
- "I need an option to select the skills while we type there. Not like this."
- "Yes, I made up my mind. It needs to be removed completely."

## 15. Writing a Box (1 January 2027)

Said after he typed `$` in the dialog that adds a Box and no skills were listed. The spelling is corrected; the words are his.

- "We do not need two separate chat boxes. We need to reuse the same component from T3."
- "It should be exactly like the main T3. We must have location or no location like T3."
- "Why am I not able to add a project? It should be able to add that."
- "It should be just like the main chat. You will not implement any features. You will just enable the ones which are already there."

Said after he saw the Box being written on a separate page:

- "It does not look natural when I type the prompt of the Box. It opens a new chat, which is fine, but it does not give any indication of how it can be used or where it will go."
- "Ideally I would prefer having this box in the same Board, but with all these functionalities."

## 16. After the first review of the Board (1 January 2027)

Said after an agent reviewed the Board and he used it himself. The spelling is corrected; the words are his.

The header of a Sub-canvas:

- "'Use at another location' looks so misleading. By default it should just show the folder where it is at."
- "Check how T3 works. By default when you are in the chat it shows the things the way they are, where they are."
- "The colour button is not visible. I need to click on the three dots as well. Export is wrong, it looks like import."

Run:

- "The Run button is wrong. It just starts running things. At least it should have a box to confirm."
- "Biggest bug I found: when I click on Run it continues the same message. That was not needed. It should start a new one. When I click on Run it should show the box telling that."
- On the words in that box ("Each Box this run reaches starts a new chat. 1 Box has a chat now. That chat leaves the Board. It stays in T3 Code and is not stopped."): "No long message like this. Be a simple and easy to understand message. And remove that."

Removing:

- "Canvas delete is just wrong. I deleted one sub-canvas and only the sub-canvas was deleted, not the items in it. All should be deleted. And it should show the confirm box telling what will happen."
- "Undo should be there if it is provided in T3. No new implementation, ever."

Human approval:

- "No means it will just stop, telling it is no."

The rest of the review:

- "General rule: no new implementation for them. Follow the T3 standard."
- "You can ignore small review items like the ones for the touch screen."

The runs of a Sub-canvas, to be worked on last:

- "In each sub-canvas we need the history of the sub-canvas's runs. If I run one now and a few Boxes ran, that is one run for that sub-canvas. When I click on Run again, it will start new fresh chats for them, but the older runs and the older history of that sub-canvas should be there."
- "I really want it to be visible in the same canvas but without cluttering the UI. This is one item, so let's work on that at the last."

## 17. Runs, and the second review (1 January 2027, later)

Said after he ran a Sub-canvas a second time, and after a second agent reviewed the Board. The spelling is corrected; the words are his.

Runs:

- "I started a new run. Where are the older runs? How do you show the history for a sub-canvas?"
- "No new implementation allowed. Tell me if that is possible or not. Only minimal or smallest changes that are legit are allowed."
- "Yes of course that is needed. But tell me how you will show the runs. And yes, we are calling it runs."

What he was then told, and answered "Ok. Implement it." to (the list is the session's words, the answer is his):

- Each run of a sub-canvas is its own T3 Code thread group in the left-hand list, named by the sub-canvas and when the run started, for example "Walk test · run 1 Jan 15:40".
- Every chat the run starts is in that group, also one it reaches later through a Line or an approval, and also a Box in another sub-canvas that a Line leads to.
- The older runs stay in the list as their own groups. The canvas shows the current run.
- Run from a Start, and "Run again" on one Box inside a sub-canvas, is one run with its own group. A Box in no sub-canvas stays in the "Board" group.
- Nothing new is built for it: thread groups are T3 Code's own, and are shown while Settings, Labs, "Thread groups" is on.

The second review (26 items, pasted by him as "Factory Board review: issues only"):

- "Fix it all."
- "Ok. Implement it. Also address the feedbacks. Run the reviews and find the issues. Use Opus subagent for it. This is not sustainable for me to find bugs and fix them. This is the final pass. Run as long as you like. Final outcome I want a proper PR with video recording. That will be the last thing you will do once all the changes were done."

What he was told of the review before he said "fix it all": real and worth fixing are items 1, 4 to 11, 15 and 20; his call are 2 (a Human approval while Workflows is off) and 3 (one click removes a Box); not legit under his rules, so left, are 13, 16 to 19 and 21 to 26; not checked were 12 and 14. This note is the session's, not his words.

## 18. The project dropdown, the history of a sub-canvas, and live runs (1 January 2027, after ticket 04 was merged)

Said after he merged the pull request of ticket 04 and used the Board again. The spelling is corrected; the words are his.

On the box "Use at another location" (its words: "A copy of this sub-canvas is added below it, with every Box set to this location. Nothing in the copy has run." with a Location field, Cancel and "Use here"):

- "This is still not good."
- "On our main page we just select the project like this." (His picture: T3 Code's new-chat page, "What should we build in gamma?", with the project dropdown open. It has a search field, the projects, a pin on the chosen one, and "Add project".)
- "We need the selected project shown by default in the Board as a dropdown. The exact same component as the main chat box."
- "It will be somewhere here." (His picture: the header of a sub-canvas, where the project name, "+ Box", "Run", the colour and the three dots are.)
- "And also when I run it in the host it should show it."

History:

- "Also, are we showing history or not? I do not see the history."
- "Why are you not showing the history for each sub-canvas?"
- "It will be a session and it must be shown there. Not per Box. Show it per canvas."

Live runs:

- "Not only that. If I have a sub-canvas running 2 live runs, then in the canvas it should also show that it is running."
- "Remember, we have one and only one goal. This will be a software factory. So a user like me needs to see all running things properly."
- "And the canvas also keeps updating values as much as it can, without adding code anti-patterns."

How to work:

- "Think end to end. Fan out adversarial review using Opus subagents. Once that is done, then only act."

The ticket for it:

- "Create a spec file for these changes. I will start a new session and will pass your spec to that session."
- "You need to tell, as the first instruction to that session, that it should make a new branch."
- "That new agent will need to make the same PR."
- "Do not put file names etc. in the spec."

Said when he gave the ticket to the new session:

- "Our app is almost over." "I created a new spec. Implement that. And make a PR."
- "In the PR have the features as videos rather than words."
- "Create a new branch first and start. No bs git commands."

Said when the new session asked him the first of the ticket's four questions (what picking another project in the dropdown does, with "CI", "gamma" and "beta" as the example):

- "No question." "What are you doing?" "What are you talking, beta, gamma?"

He gave no answer to any of the four, so none is recorded as his. Each is settled by what T3 Code itself does and, where T3 Code does not say, by the design. One of them departs from the design. Ticket 06 says how each was settled under "Answer", and each stays his to overrule. This note is the session's, not his words.

## 19. Hooks that start a sub-canvas by themselves (1 and 2 January 2027)

The spelling is corrected; the words are his.

Said on 1 January 2027, while the ticket for it was written.

What he wants:

- "I want this to have many, many hooks for starting the sub-board. This will make the Board super active, e.g. hooks for a GitHub PR made, hooks for a review, etc. Something that I can make. Mainly for CI we need."
- "We need more types of start here, e.g. script, bash, or cron jobs for starting. That way people can also create custom ones. That is the goal."
- "Even consider the ones that I have not asked for. Add all of the ones that are possible."
- "We can have many triggers for each sub-canvas, so make sure to add that."

Where hooks are:

- "Having hooks that are canvas level."
- "Hooks can be on their own. And yes, we can do some things with hooks. But a component like Hook is needed outside too."
- "That hook should show after clicking on Add. That is needed." He said this about a "Hooks" button in the toolbar, which was wrong.

How it may be built:

- "No new code or no custom code. All components must be from T3."
- "No custom code is allowed. We need to use only existing features, or let the user write that."
- "It must match 100% with all components. No fake or new components."

The example that is the definition of done:

- "Add one example there which will be part of the ticket as well. It should be a new sub-canvas for this scenario: when any new PR is created, that should start a new agent, and that agent will review the PR in brief and send an image to messenger."
- "We need some component for that, if T3 already has it. Otherwise it is fine, no need to worry. But that will be the definition of done."

On the ticket:

- "That ticket will need this HTML as reference. But tell the ticket that the actual implementation can be better and needs to be more accurate also."
- "All of your suggestions should not be taken seriously. I need to focus on the outcome rather than the how."

Said on 2 January 2027, when he gave the ticket to the session that builds it:

- "Start on new tickets. PR is done and merged. You need to create a new branch. But start with this ticket. Ask me questions now if you have any. Otherwise, do until you finish the PR with video and proof."

His answers to that session's questions. Each question is given as it was put to him.

Asked "Which messenger should get the image of the PR review?", with Telegram, Slack and WhatsApp as the choices:

- "Question back to you. Do we have connectors in T3 or not? I do not want custom code. Tell me again."

He was then told that T3 Code has connectors under Settings, Tools (MCP servers), and none for a messenger out of the box, and was asked which connector the agent should send the image with:

- "We can add a custom connector for Slack. But again, tell me how people will add connectors. What if a person needs to add a custom connector? That should also be needed. But Slack works for me now."

Asked "When a hook fires, should it tell the first Box what happened? Example: PR 128 is opened and the first Box gets the text 'PR 128 was opened' with its link.":

- "Yes. But based on user configuration. The hook will emit an event that will be programmable. That is the goal here. We will not have any logic. But the user will add that logic. Maybe we need to introduce a global var that anyone can use in those boxes. In ${format.var}."

He was then asked whether the Board should fill in `${hook.…}` from the event. The example was a Box with the prompt "Review ${hook.body.pull_request.html_url} in brief". Choice 1 was: "Yes, ${hook.…} in any Box. Every Box the run reaches can name a value of the event that started the run, such as ${hook.body.action}. It is filled in when the Box starts. The Board adds no other logic: you write what is used." Choice 2 was the hook's own text only, reaching the first Box the way an OUTPUT does.

- "1 is good. Also make sure it makes sense. E.g. one box can pass info to another as well, right? Have we thought about that? E.g. each chat box can update the variable ${output} or some custom variable. And the next box will get that. And output can be a default variable. I want the user to have that standard. But no custom. Something that is very intuitive and less code is needed."

Told that T3 Code's own scheduled task can only start a chat and not a Start on the Board, and asked to pick between a small piece of new code in T3 Code's scheduler, so that the steps start at once, and one small chat that runs first on every firing:

- "No. We want the feature for our thing. So you need to change logic or add a new component for that."

How that is read: no chat runs in between. The steps start at once, and T3 Code's logic is changed, or a component is added, where the Board needs it. This reading is the session's, not his words.

Asked which repository the real pull request of the proof may be opened in:

- "This PR. When you create a PR then I want it to be fired. Also I will have one more sub-canvas that will monitor issues on all of my repos or some of my repos. I will use this canvas for that."

## 20. Triggers, not hooks (2 January 2027, after the pull request of ticket 07 was opened)

Said after pull request 6 was opened and he used the Board on his own T3 Code. The spelling is corrected; the words are his.

The pull request:

- "Why does the PR not have a video? Add the video there."
- "Add a rule in the .claude folder that any time a PR is created, that time the agent should get the instruction for adding the video."
- "Once the PR is created do not do anything. That is all."
- "Make sure all changes from local are there. The .claude folder has a setting and a hook there. That should also go into the PR."
- "There should be 0 things in git diff."
- "Do not keep making gh use. Create the PR and stop."
- "0 reason for you to open the PR in the browser."

Where the example is:

- "Why did you not create the trigger for the PR on my local T3? Create that. That is how we will test."

The name, and the types:

- "Why are we calling it a hook? Is that the right word? Is it actually a hook of T3 or not?"
- "You also have a hook for cron etc. That is not a hook."
- "Why do all of them have the same box and are called a hook? Nothing makes sense. There are events for a PR, and then there are cron jobs etc. What are T3 components and what are not? We cannot mix them all."
- "We need it to be trigger and have different trigger types. We cannot combine them all together."
- "Also we need flexibility. Like bash and cron, which are user-doable: they must be powerful and custom." He typed "poero and custon"; "powerful and custom" is the session's reading of it.

His order of work:

- "Fix all your faults. Once that is done, make all the changes that we talked about. Once that is done, 'App review cycle': update this one. This one needs to be a hook for this repo. Whenever a git commit command is done, this workflow should start on my T3. And the workflow will remain as it is."
- "Fix end to end, then fan out Opus subagents for review."
- "Review each and every component. Like a button etc., to every small item."
- "Currently a sub-graph has no id. I cannot tell you which sub-graph etc."
- "Even buttons are not up to the T3 standard."
- "Review each and every component. Like the smallest UX issue to the biggest function thing."

Said later the same day, while the rework was in a separate worktree and his own T3 Code showed none of it:

- "Stop using worktree etc. Finish the change."
- "Do all of them and run 10 reviews."
- "Once you are done, we will have many triggers and workflows on local (sub-graphs) for my own PR reviews."
- "Your job is not to make fluff but add useful things."

On the code itself:

- "Re-check your code for anti-patterns and BS that you might have added. No hardcoding values in random places."
- "Check the standard of the rest of T3 Code and follow as exactly as you can."
- "You have added lots of comments in the code that are inline, as well as hardcoded values. That is not allowed."
- "Mock tests must be removed. All tests must be useful and good. No BS tests."
- "Also add as many negative tests as well as edge-case tests as possible. Fan out subagents for that. Do many things in parallel."

On rules for agents:

- "If you see an agent messing up, make a rule for that and put the rule in the .claude folder."
- "Keep making rules in the .claude folder with proper namespaces, as well as use a proper selector for rules."

How that is kept: the rules are files under `.claude/rules/`, in a folder for their subject, each naming the files it applies to. This is the session's doing, not his words.

What he was told before he gave that order, and did not object to: the word "Hook" goes and the step is called a Trigger, T3 Code's own word. Add shows types and not one mixed list, each with its own form and its own look: Webhook, Schedule and Workflow, which are T3 Code's, and Custom, which is what a person writes (a command for any script, a crontab line, or a workflow file of their own). A Box names a value of what started its run as `${trigger.…}`. This note is the session's, not his words.
