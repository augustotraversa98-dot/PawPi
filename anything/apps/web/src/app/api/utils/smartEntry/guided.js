// Guided Quick add: the app asks one question at a time ("Rabies vaccine: done? when?") and the owner answers by voice or
// text. The app sends only the TOPIC KEY; the words the model sees are written here, on the server, so nothing the client
// sends can become an instruction. Each topic tells the model what a short answer ("yes, in March", "no", "not yet") means.

export const GUIDED_TOPICS = Object.freeze({
  rabies: "Has the pet had its rabies vaccine? If yes, when was the last one, and when is the next one due?",
  core_vaccine:
    "Has the pet had its core combination vaccine (for a dog: distemper/parvo, e.g. 'séxtuple'; for a cat: 'triple felina')? If yes, when?",
  deworming: "When was the pet last dewormed (internal parasites), and with which product?",
  flea_tick: "Which flea and tick protection does the pet use, and when was it last given?",
  food: "What does the pet eat, how much, and at what times?",
  walks: "How often and at what times does the pet go for walks, and for how long?",
  weight: "How much does the pet weigh?",
  medications: "Does the pet take any medication now? Which one, what dose, how often, and for how long?",
  allergies: "Does the pet have any allergies? To what, and what happens?",
  conditions: "Does the pet have any health condition a vet has diagnosed?",
});

export const GUIDED_TOPIC_KEYS = Object.freeze(Object.keys(GUIDED_TOPICS));

/** The topic key when it is one of ours, else null. */
export function readTopic(value) {
  return typeof value === "string" && Object.hasOwn(GUIDED_TOPICS, value) ? value : null;
}

/** The lines added to the model's message when the owner is answering a guided question. */
export function topicLines(topic) {
  const question = GUIDED_TOPICS[topic];
  if (!question) return [];
  return [
    `The owner is answering this question from the app: "${question}"`,
    "Read the owner's text as the answer to that question. A bare yes with a date is that record on that date. " +
      "\"No\", \"not yet\" or \"I don't know\" is no record: answer with no items for it.",
  ];
}
