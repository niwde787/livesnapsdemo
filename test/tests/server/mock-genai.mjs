export class GoogleGenAI {
  constructor() {
    this.models = { generateContent: async (req) => {
      globalThis.__lastGen = req;
      // Mimic SDK: text is a prototype getter, not an own property.
      class Resp { constructor() { this.candidates = [{ content: { parts: [{ text: 'hello coach' }] } }]; this.sdkHttpResponse = {}; } get text() { return this.candidates[0].content.parts[0].text; } }
      return new Resp();
    } };
  }
}
