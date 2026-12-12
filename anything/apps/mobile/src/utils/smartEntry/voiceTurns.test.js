import { doneReply, endsWithDone, endsWithSend, newWords } from "./voiceTurns";

test.each(["no", "No.", "Nada más", "eso es todo", "No, eso es todo.", "listo", "That's it", "nothing else", "", "  "])(
  "'%s' answers ¿algo más? with no",
  (said) => expect(doneReply(said)).toBe(true),
);

test.each(["no comió nada", "también paseamos", "nada de agua hoy", "listo el baño de Mango"])("'%s' is more to log", (said) =>
  expect(doneReply(said)).toBe(false),
);

test("a turn that ends with 'eso es todo' keeps the rest", () => {
  expect(endsWithDone("Mango comió 200 g y eso es todo.")).toBe("Mango comió 200 g");
  expect(endsWithDone("Mango walked 3 km, that's all")).toBe("Mango walked 3 km");
  expect(endsWithDone("Mango comió todo")).toBe(null);
});

test("a voice note that ends with 'enviar' is sent without that word", () => {
  expect(endsWithSend("Mango tomó la pastilla, enviar.")).toBe("Mango tomó la pastilla");
  expect(endsWithSend("Mango took his pill. Send it")).toBe("Mango took his pill.");
  expect(endsWithSend("Mándalo")).toBe("");
  expect(endsWithSend("Mango se mandó una macana")).toBe(null);
});

test("newWords: only what the take added", () => {
  expect(newWords("Mango comió. Y paseó.", "Mango comió.")).toBe("Y paseó.");
  expect(newWords("hola", "")).toBe("hola");
});
