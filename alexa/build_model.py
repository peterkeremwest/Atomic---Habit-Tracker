# Builds the Alexa voice model (interaction-model.json) for the "atomic base" skill (named Fridge Board in the console).
# Run:  python3 alexa/build_model.py   then paste the JSON into the Alexa console (Build → JSON Editor).
import json, itertools, pathlib, re

def v(value, *syn): return {"name": {"value": value, **({"synonyms": list(syn)} if syn else {})}}
def plain(*vals): return [{"name": {"value": x}} for x in vals]
def expand(*patterns):  # "add {task} (for|to) {who}" -> every combination
    out = []
    for p in patterns:
        alts = re.split(r'(\([^)]*\))', p)
        opts = [a[1:-1].split('|') if a.startswith('(') else [a] for a in alts]
        for combo in itertools.product(*opts):
            out.append(' '.join(''.join(combo).split()))
    seen = []; [seen.append(x) for x in out if x not in seen]
    return seen
def slot(name, type_): return {"name": name, "type": type_}

types = [
  {"name": "Person", "values": [
    v("kerem", "kerem's", "karem", "kareem", "care em", "carem", "kerim"),
    v("kenzie", "kenzie's", "kenz", "kenzi", "kensie", "mckenzie", "kenzy"),
    v("both", "both of us", "us", "the two of us", "everyone", "everybody", "both of them", "the house", "the household", "our", "we", "the both of us"),
    v("me", "my", "myself", "mine", "i")]},
  {"name": "ListName", "values": [v("groceries", "grocery", "grocery list", "food", "the store"), v("shopping", "shopping list"),
    *plain("costco", "target", "trader joe's", "whole foods", "packing", "hardware", "pharmacy", "gifts", "christmas", "household",
           "wish list", "cleaning", "pet", "dog", "baby", "party", "camping", "home depot", "amazon", "errands")]},
  {"name": "TaskPhrase", "values": plain(
    "take out the trash", "do the laundry", "call mom", "pay rent", "pay the electric bill", "book a vet appointment",
    "clean the bathroom", "vacuum the living room", "water the plants", "walk the dog", "renew the car registration",
    "pick up dry cleaning", "schedule an oil change", "return the package", "buy a birthday card", "email the landlord",
    "fold the clothes", "change the sheets", "wipe the counters", "empty the dishwasher", "meal prep", "fix the sink",
    "call the doctor", "pick up the prescription", "wash the car", "send the invoice", "study for the exam",
    "clean out the fridge", "take the recycling out", "mop the kitchen floor", "order more coffee filters", "feed the cat",
    "submit timesheet", "cancel the gym membership", "reply to the wedding invite", "buy groceries", "laundry", "dishes",
    "trash", "rent")},
  {"name": "ItemPhrase", "values": plain(
    "milk", "eggs", "bread", "butter", "paper towels", "toilet paper", "dish soap", "laundry detergent", "bananas",
    "chicken breast", "olive oil", "coffee", "oat milk", "greek yogurt", "avocados", "trash bags", "shampoo",
    "toothpaste", "dog food", "cat litter", "sparkling water", "frozen pizza", "rice", "pasta", "tomato sauce",
    "ground beef", "salmon", "spinach", "apples", "cheddar cheese", "sunscreen", "phone charger", "batteries",
    "light bulbs", "aluminum foil", "zip lock bags", "hand soap", "ice cream", "orange juice", "tortillas",
    "milk and eggs", "salt and pepper", "mac and cheese")},
  {"name": "EventPhrase", "values": plain(
    "dentist", "dinner with mom", "doctor's appointment", "yoga class", "date night", "movie night", "work",
    "haircut", "vet appointment", "game night", "brunch with friends", "flight to new york", "parent teacher conference",
    "birthday party", "team meeting", "gym", "farmers market", "cleaning day", "grocery run", "therapy",
    "oil change", "concert", "soccer practice", "book club", "wedding", "lunch with kenzie", "call with the landlord")},
]

intents = [
  {"name": "AddTaskIntent", "slots": [slot("task", "TaskPhrase"), slot("who", "Person"), slot("date", "AMAZON.DATE")],
   "samples": expand(
     "add {task} (for|to) {who}", "add {task} (for|to) {who} {date}", "add {task} (for|to) {who} (on|by|for) {date}",
     "add {task} to {who} (to do|todo|task|tasks) list", "add {task} to {who} (to do|todo|task|tasks) list (for|on|by) {date}",
     "add a (task|to do) (for|to) {who} to {task}", "add a (task|to do) {task} (for|to) {who}",
     "remind {who} to {task}", "remind {who} to {task} {date}", "remind {who} to {task} (on|by) {date}",
     "(tell|ask) {who} to {task}", "{who} (needs|need) to {task}", "{who} (needs|need) to {task} {date}",
     "(add a task|add a to do|new task|new to do) {task}", "add (the |)task {task}")},
  {"name": "CompleteTaskIntent", "slots": [slot("task", "TaskPhrase"), slot("who", "Person")],
   "samples": expand("(mark|check off|tick off) {task} (as |)(done|complete|finished|off|)", "(mark|check off) {who} {task} (as |)(done|complete|)",
                     "{task} is done", "{who} (did|finished|has done) {task}", "(i|we) (did|finished) {task}", "(complete|finish) (the task |){task}")},
  {"name": "AddToListIntent", "slots": [slot("item", "ItemPhrase"), slot("list", "ListName")],
   "samples": expand("(add|put) {item} (to|on) (the |my |our |){list}( list|)", "(add|put) {item} on the {list}( list|)",
                     "we need {item}", "we (need|are out of|ran out of|are low on) {item}", "(we're|we are) out of {item}",
                     "(add|put) {item} (to|on) (the |our |)(shopping|grocery) list", "(add|put) {item} (to|on) (the |my |our |){list} list too")},
  {"name": "RemoveFromListIntent", "slots": [slot("item", "ItemPhrase"), slot("list", "ListName")],
   "samples": expand("(remove|delete|take|cross) {item} (from|off) (the |my |our |){list}( list|)",
                     "(remove|delete|cross off) {item}", "(take|cross) {item} off (the |my |our |)list", "we (got|have|bought) {item}",
                     "(i|we) (got|have|bought) the {item}")},
  {"name": "ReadListIntent", "slots": [slot("list", "ListName")],
   "samples": expand("what's on (the |my |our |){list}( list|)", "what is on (the |my |our |){list}( list|)",
                     "(read|tell me) (the |my |our |){list}( list|)", "what do we need from {list}", "what's on (the |our |)list",
                     "what (lists|list) do (we|i) have", "which lists do (we|i) have", "read (my|our|all) lists",
                     "(list|name|tell me) (my|our|all|all of my|all of our) lists", "what are (my|our|the) lists", "what lists are there")},
  {"name": "AddEventIntent", "slots": [slot("event", "EventPhrase"), slot("who", "Person"), slot("date", "AMAZON.DATE"),
                                        slot("time", "AMAZON.TIME"), slot("endTime", "AMAZON.TIME")],
   "samples": expand(
     "(add|schedule|put|book) {event} (on|for) {date} at {time}", "(add|schedule|put|book) {event} {date} at {time}",
     "(add|schedule|put|book) {event} (on|for) {date} at {time} (for|with) {who}", "(add|schedule|put|book) {event} {date} at {time} (for|with) {who}",
     "(add|schedule|put|book) {event} at {time} (on|for) {date} (for|with) {who}", "(add|schedule|put|book) {event} at {time} (for|with) {who}",
     "(add|schedule|put|book) {event} at {time}", "(add|schedule|put|book) {event} at {time} {date}",
     "(add|schedule|put|book) {event} (on|for) {date} from {time} to {endTime}", "(add|schedule|put|book) {event} {date} from {time} to {endTime}",
     "(add|schedule|put|book) {event} (on|for) {date} from {time} to {endTime} (for|with) {who}", "(add|schedule|put|book) {event} from {time} to {endTime} (for|with) {who}",
     "(add|schedule|put|book) {event} from {time} to {endTime}", "(add|schedule|put|book) {event} (on|for) {date} (for|with) {who}",
     "(add|schedule|put) {event} (on|to) the calendar (on|for) {date}", "(add|schedule|put) {event} (on|to) the calendar (on|for) {date} at {time}",
     "(add|schedule|put) {event} (on|to) the calendar", "(add|schedule|put) {event} (on|to) (the|our|my) calendar for {who}",
     "{who} (has|have) {event} (on|) {date} at {time}", "{who} (has|have) {event} at {time}",
     "(add an|new|create an) (event|appointment) {event}", "(add an|new|create an) (event|appointment) {event} (on|for) {date}")},
  {"name": "MoveEventIntent", "slots": [slot("event", "EventPhrase"), slot("date", "AMAZON.DATE"), slot("time", "AMAZON.TIME")],
   "samples": expand("(move|reschedule|push|change) (the |my |our |){event} to {date}", "(move|reschedule|push|change) (the |my |our |){event} to {time}",
                     "(move|reschedule|push|change) (the |my |our |){event} to {date} at {time}", "(move|reschedule|push|change) (the |my |our |){event} to {time} {date}",
                     "(move|reschedule|change) (the |my |our |){event}", "(change|update) the time (of|for) {event} to {time}",
                     "(make|have) (the |){event} (at|start at) {time}", "(make|have) (the |){event} on {date}")},
  {"name": "RenameEventIntent", "slots": [slot("event", "EventPhrase"), slot("newName", "EventPhrase")],
   "samples": expand("rename (the |my |our |){event} to {newName}", "(change|call) (the |my |our |){event} (to|instead) {newName}",
                     "change the name of (the |){event} to {newName}")},
  {"name": "CancelEventIntent", "slots": [slot("event", "EventPhrase"), slot("onDate", "AMAZON.DATE")],
   "samples": expand("(cancel|delete|remove) (the |my |our |){event}", "(cancel|delete|remove) (the |my |our |){event} (on|for) {onDate}",
                     "(cancel|delete|remove) (the |my |our |){event} {onDate}", "(remove|take) (the |my |our |){event} (from|off) the calendar",
                     "(cancel|delete|remove) the {event} (event|appointment)")},
  {"name": "FollowUpIntent", "slots": [slot("who", "Person"), slot("date", "AMAZON.DATE"), slot("time", "AMAZON.TIME"), slot("endTime", "AMAZON.TIME")],
   "samples": expand("{who}", "(for|it's for|it is for) {who}", "{time}", "at {time}", "(it's|it is) at {time}", "{date}", "(on|for) {date}", "to {date}", "to {time}",
                     "{date} at {time}", "(on|to) {date} at {time}", "from {time} to {endTime}", "{date} from {time} to {endTime}")},
  {"name": "AMAZON.HelpIntent", "samples": []}, {"name": "AMAZON.StopIntent", "samples": []},
  {"name": "AMAZON.CancelIntent", "samples": []}, {"name": "AMAZON.NavigateHomeIntent", "samples": []},
  {"name": "AMAZON.FallbackIntent", "samples": []},
]
# Alexa refuses a sample that appears in two intents
bad = [s for it in intents for s in it["samples"] if re.search(r"[^a-z' {}A-Z.]", s)]
assert not bad, bad
seen = {}
for it in intents:
    for s in it["samples"]:
        assert s not in seen, f"'{s}' is in both {seen[s]} and {it['name']}"
        seen[s] = it["name"]
model = {"interactionModel": {"languageModel": {"invocationName": "atomic base", "intents": intents, "types": types}}}
out = pathlib.Path(__file__).with_name("interaction-model.json")
out.write_text(json.dumps(model, indent=2) + "\n")
print(out, sum(len(i["samples"]) for i in intents), "sample sentences")
