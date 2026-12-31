# Owner's words

These are Nick's own statements about this project, in the order he made them (29 and 30 December 2026). Only spelling and grammar have been cleaned. Nothing has been added.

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
