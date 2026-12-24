/**
 * The wrapper around the OpenAI client, run against the real library with only the network replaced.
 * @jest-environment node
 */
import { OpenAIService } from '../openai';

const reply = (message: object, status = 200): Response =>
  new Response(JSON.stringify(status === 200 ? { choices: [{ message }] } : { error: message }), {
    status,
    headers: { 'content-type': 'application/json' },
  });

function service(response: () => Response) {
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return response();
  };
  return { ai: new OpenAIService({ apiKey: 'test', fetchImpl }), bodies };
}

const generate = (ai: OpenAIService) =>
  ai.generateWithFunctionCalling<{ code: string }>('system', 'user', { type: 'object' }, 'pick_code');

describe('OpenAIService', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('forces the named function and returns its parsed arguments', async () => {
    const { ai, bodies } = service(() =>
      reply({ tool_calls: [{ id: '1', type: 'function', function: { name: 'pick_code', arguments: '{"code":"6109.10"}' } }] }),
    );
    await expect(generate(ai)).resolves.toEqual({ code: '6109.10' });
    expect(bodies[0]).toMatchObject({
      model: 'gpt-4o-mini',
      max_tokens: 2000,
      tool_choice: { type: 'function', function: { name: 'pick_code' } },
    });
  });

  it.each([
    ['a plain text answer', { content: 'I would rather chat' }],
    ['a custom tool call', { tool_calls: [{ id: '1', type: 'custom', custom: { name: 'pick_code', input: 'x' } }] }],
  ])('rejects %s instead of returning nothing', async (_name, message) => {
    await expect(generate(service(() => reply(message)).ai)).rejects.toThrow('No function call returned');
  });

  it('returns text, and surfaces an API refusal', async () => {
    await expect(service(() => reply({ content: 'Hello' })).ai.generateText('s', 'u')).resolves.toBe('Hello');
    await expect(service(() => reply({ message: 'bad key' }, 401)).ai.generateText('s', 'u')).rejects.toThrow('bad key');
  });
});
