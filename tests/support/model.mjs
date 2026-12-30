// A stand-in for a language model, at the address the local server asks. It
// speaks as much of OpenAI's API as the server uses, and keeps what it was asked.
import {createServer} from 'node:http'

export const PORT = 8798

/** `reply(question)` gives the JSON the model answers with, or {status, body} for a whole answer. */
export async function model() {
  const asked = []
  const it = {asked, reply: () => ({}), close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve)))}
  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const question = {path: request.url, authorization: request.headers.authorization, ...JSON.parse(text)}
    asked.push(question)
    const reply = await it.reply(question)
    const [status, body] = reply.status ? [reply.status, reply.body] : [200, {
      status: 'completed', output: [{type: 'reasoning'}, {type: 'message', content: [{type: 'output_text', text: JSON.stringify(reply)}]}], usage: {input_tokens: 100, output_tokens: 20},
    }]
    response.writeHead(status, {'content-type': 'application/json'}).end(JSON.stringify(body))
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(PORT, '127.0.0.1', resolve))
  return it
}

export const wordsIn = (question) => question.input.at(-1).content.find(({type}) => type === 'input_text').text
