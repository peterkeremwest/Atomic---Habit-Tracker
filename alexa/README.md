# Alexa skill: "atomic base"

Talk to Atomic through any Echo on your Amazon account:

| Say | What happens |
|---|---|
| "Alexa, ask atomic base to add take out the trash for Kenzie tomorrow" | a to-do on Kenzie's Today, due tomorrow |
| "Alexa, ask atomic base to remind both of us to pay rent" | the same to-do for each of you; checking it off checks both |
| "Alexa, ask atomic base to add milk and eggs to groceries" | two items on the shared Groceries list |
| "Alexa, tell atomic base we're out of coffee" | coffee on the grocery or shopping list |
| "Alexa, ask atomic base to remove eggs from groceries" | eggs taken off the list |
| "Alexa, ask atomic base what's on the groceries list" | reads the unchecked items |
| "Alexa, ask atomic base to add dinner with Mom Friday at 7 for both of us" | an event on both calendars, 7–8 PM |
| "Alexa, ask atomic base to move dinner with Mom to 8" | moves it (both copies), keeping its length |
| "Alexa, ask atomic base to rename dentist to dentist cleaning" | renames it |
| "Alexa, ask atomic base to cancel the dentist" | takes it off the calendar |
| "Alexa, ask atomic base to mark laundry as done" | checks off the to-do |

If you don't say who it's for, or what time an event is, Alexa asks. Answer with just the name ("Kenzie", "both") or the time ("at 3").
"For me" also gets the question, because an Echo can't tell who is talking.

## Files
- `interaction-model.json` — the voice model you paste into the Alexa console. **Don't edit it by hand:** change `build_model.py`, then run `python3 alexa/build_model.py`.
- The code that does the work is `backend/src/alexa/alexa.js` (tested by `test/alexa.backend.test.mjs`), deployed with the rest of the backend.

## One-time setup
1. Sign in at **developer.amazon.com/alexa/console/ask** with the **same Amazon account as your Alexa devices** (your Fire TV).
2. **Create Skill** → name `Fridge Board`, locale **English (US)** → type **Other** → model **Custom** → hosting **Provision your own** → template **Start from scratch** → Create.
3. **Build → Interaction Model → JSON Editor**: drop in `interaction-model.json` (or paste its contents) → **Save** → **Build skill**. The build takes a minute or two.
4. **Build → Endpoint**: copy **Your Skill ID** (`amzn1.ask.skill.…`).
5. Put it in `backend/samconfig.toml`, in the `parameter_overrides` line, together with your Atomic login email:
   `AlexaSkillId="amzn1.ask.skill.…" AlexaOwnerEmail="you@example.com"`
   then in PowerShell, from the `backend` folder: `sam build`, then `sam deploy`. The last lines show **AlexaFunctionArn**.
6. Back on **Endpoint**: choose **AWS Lambda ARN**, paste the ARN into **Default Region** → **Save Endpoints**.
7. **Test** tab → set "Skill testing is enabled in" to **Development**. Type `ask atomic base to add milk to groceries` to try it,
   then say it to the Fire TV. A skill in development works on every Alexa device registered to your Amazon account, without publishing.

**Always start with "ask atomic base to …" (or "tell atomic base …"), never "open atomic base".** The new Alexa treats "open" as opening an app on the device and answers "atomic base is not supported on this device" without ever reaching the skill.
Avoid names with household or device words (fridge, home, kitchen, lights, stream): Alexa sends those to its smart-home or video controls instead.
