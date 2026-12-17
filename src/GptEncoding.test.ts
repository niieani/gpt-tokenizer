import fs from 'fs'
import path from 'path'
import { describe, expect, test } from 'vite-plus/test'
import { ALL_SPECIAL_TOKENS } from './constants.js'
import {
  type ChatMessage,
  type EncodeOptions,
  GptEncoding,
} from './GptEncoding.js'
import {
  type ChatModelName,
  type EncodingName,
  type ModelName,
  chatModelParams,
  DEFAULT_ENCODING,
  encodingNames,
  modelToEncodingMap,
} from './mapping.js'
import * as models from './models.js'
import * as modelsMap from './modelsMap.js'
import { resolveEncoding } from './resolveEncoding.js'
import { EndOfPrompt, EndOfText } from './specialTokens.js'

const explicitDisallowedPolicies: [string, EncodeOptions][] = [
  ['no allowed set', { disallowedSpecial: new Set([EndOfText]) }],
  [
    'all allowed',
    { allowedSpecial: 'all', disallowedSpecial: new Set([EndOfText]) },
  ],
  [
    'all allowed in a set',
    {
      allowedSpecial: new Set(['all']),
      disallowedSpecial: new Set([EndOfText]),
    },
  ],
  [
    'overlapping sets',
    {
      allowedSpecial: new Set([EndOfText]),
      disallowedSpecial: new Set([EndOfText]),
    },
  ],
]

describe('generated model exports', () => {
  test.each(['gpt2', 'gpt-2'])(
    '%s uses the GPT-2 encoding',
    async (modelName) => {
      const mod = await import(`./model/${modelName}.ts`)

      expect(modelToEncodingMap[modelName as ModelName]).toBe('gpt2')
      expect(mod.default.vocabularySize).toBe(50_257)
    },
  )

  test('gpt-5 re-exports the chat token counter helper', async () => {
    const mod = await import('./model/gpt-5.js')
    const encoding = mod.default

    expect('countChatCompletionTokens' in mod).toBe(true)
    expect(mod.countChatCompletionTokens).toBe(
      encoding.countChatCompletionTokens,
    )
  })

  test('gpt-3.5-turbo-0613 omits the chat token counter helper', async () => {
    const mod = await import('./model/gpt-3.5-turbo-0613.js')

    expect('countChatCompletionTokens' in mod).toBe(false)
  })
})

test('gpt2 encoding is token-compatible with r50k_base', async () => {
  const gpt2 = await import(`./encoding/${'gpt2'}.js`).then(
    (mod) => mod.default,
  )
  const r50kBase = await import('./encoding/r50k_base.js').then(
    (mod) => mod.default,
  )
  const samples = ['Hello, world!', 'indivisible', 'hello 👋 world 🌍']

  expect(gpt2.vocabularySize).toBe(50_257)
  for (const sample of samples) {
    expect(gpt2.encode(sample)).toEqual(r50kBase.encode(sample))
  }
})

const sharedResults = {
  space: [220],
  tab: [197],
  'This is some text': [1_212, 318, 617, 2_420],
  indivisible: [521, 452, 12_843],
  'hello 👋 world 🌍': [31_373, 50_169, 233, 995, 12_520, 234, 235],
  decodedHelloWorldTokens: ['hello', ' ', '👋', ' world', ' ', '🌍'],
  'toString constructor hasOwnProperty valueOf': [
    1_462, 10_100, 23_772, 468, 23_858, 21_746, 1_988, 5_189,
  ],
  'hello, I am a text, and I have commas. a,b,c': [
    31_373, 11, 314, 716, 257, 2_420, 11, 290, 314, 423, 725, 292, 13, 257, 11,
    65, 11, 66,
  ],
}

const o200kBaseResults = {
  space: [220],
  tab: [197],
  'This is some text': [2_500, 382, 1_236, 2_201],
  indivisible: [521, 349, 181_386],
  'hello 👋 world 🌍': [24_912, 61_138, 233, 2_375, 130_321, 235],
  decodedHelloWorldTokens: ['hello', ' ', '👋', ' world', ' ', '🌍'],
  'toString constructor hasOwnProperty valueOf': [
    935, 916, 9_220, 853, 18_555, 3_895, 1_432, 2_566,
  ],
  'hello, I am a text, and I have commas. a,b,c': [
    24_912, 11, 357, 939, 261, 2_201, 11, 326, 357, 679, 179_663, 13, 261,
    17_568, 22_261,
  ],
}

const results = {
  gpt2: sharedResults,
  o200k_base: o200kBaseResults,
  o200k_harmony: o200kBaseResults,
  cl100k_base: {
    space: [220],
    tab: [197],
    'This is some text': [2_028, 374, 1_063, 1_495],
    indivisible: [485, 344, 23_936],
    'hello 👋 world 🌍': [15_339, 62_904, 233, 1_917, 11_410, 234, 235],
    decodedHelloWorldTokens: ['hello', ' ', '👋', ' world', ' ', '🌍'],
    'toString constructor hasOwnProperty valueOf': [
      6_712, 4_797, 706, 19_964, 907, 2_173,
    ],
    'hello, I am a text, and I have commas. a,b,c': [
      15_339, 11, 358, 1_097, 264, 1_495, 11, 323, 358, 617, 77_702, 13, 264,
      8_568, 10_317,
    ],
  },
  p50k_base: sharedResults,
  p50k_edit: sharedResults,
  r50k_base: sharedResults,
} satisfies Record<EncodingName, unknown>

const offsetPrompts = [
  // Basic prompt with "hello world"
  'hello world',

  // Basic prompt with special token end of text token
  `hello world${EndOfText} green cow`,

  // Chinese text: "我非常渴望与人工智能一起工作"
  '我非常渴望与人工智能一起工作',

  // Contains the interesting tokens b'\xe0\xae\xbf\xe0\xae' and b'\xe0\xaf\x8d\xe0\xae'
  // in which \xe0 is the start of a 3-byte UTF-8 character
  'நடிகர் சூர்யா',

  // Contains the interesting token b'\xa0\xe9\x99\xa4'
  // in which \xe9 is the start of a 3-byte UTF-8 character and \xa0 is a continuation byte
  ' Ġ除',
]

const testPlans = loadTestPlans()

describe.each(encodingNames)('%s', (encodingName: EncodingName) => {
  const encoding = GptEncoding.getEncodingApi(encodingName, resolveEncoding)

  const {
    decode,
    decodeGenerator,
    decodeAsyncGenerator,
    encode,
    isWithinTokenLimit,
    countTokens,
  } = encoding

  describe.each(explicitDisallowedPolicies)(
    'explicit disallowed specials: %s',
    (_, options) => {
      const input = `a${EndOfText}b`
      test.each([
        ['encode', () => encode(input, options)],
        [
          'encodeGenerator',
          () => [...encoding.encodeGenerator(input, options)].flat(),
        ],
        ['countTokens', () => countTokens(input, options)],
        ['isWithinTokenLimit', () => isWithinTokenLimit(input, 100, options)],
      ] as const)('%s rejects a forbidden literal', (_, run) => {
        expect(run).toThrowError(/Disallowed special token found/)
      })

      test('does not modify caller-owned sets', () => {
        const allowedBefore =
          typeof options.allowedSpecial === 'object'
            ? new Set(options.allowedSpecial)
            : options.allowedSpecial
        const disallowedBefore = new Set(options.disallowedSpecial)
        encode('ordinary text', options)
        expect(options.allowedSpecial).toEqual(allowedBefore)
        expect(options.disallowedSpecial).toEqual(disallowedBefore)
      })
    },
  )

  test('preserves empty, default and all special-token policies', () => {
    for (const options of [
      undefined,
      {},
      { disallowedSpecial: 'all' },
      { disallowedSpecial: new Set(['all']) },
    ] satisfies (EncodeOptions | undefined)[]) {
      expect(() => encode(EndOfText, options)).toThrowError(
        /Disallowed special token found/,
      )
    }

    const ordinary = encode(EndOfText, { disallowedSpecial: new Set() })
    expect(ordinary.length).toBeGreaterThan(1)
    expect(decode(ordinary)).toBe(EndOfText)
    for (const options of [
      { disallowedSpecial: new Set<string>() },
      { disallowedSpecial: new Set([EndOfPrompt]) },
    ]) {
      expect(encode(EndOfText, options)).toEqual(ordinary)
      expect([...encoding.encodeGenerator(EndOfText, options)].flat()).toEqual(
        ordinary,
      )
      expect(countTokens(EndOfText, options)).toBe(ordinary.length)
      expect(isWithinTokenLimit(EndOfText, 100, options)).toBe(ordinary.length)
    }

    expect(
      encode(EndOfText, {
        allowedSpecial: new Set([EndOfText]),
        disallowedSpecial: 'all',
      }),
    ).toHaveLength(1)
  })

  describe('encode and decode', () => {
    test.each(offsetPrompts)('offset prompt: %s', (str) => {
      expect(
        decode(encode(str, { allowedSpecial: ALL_SPECIAL_TOKENS })),
      ).toEqual(str)
    })
  })

  describe('basic functionality', () => {
    const result = results[encodingName]
    test('empty string', () => {
      const str = ''
      expect(encode(str)).toEqual([])
      expect(decode(encode(str))).toEqual(str)
      expect(isWithinTokenLimit(str, 0)).toBe(0)
      expect(isWithinTokenLimit(str, 3)).toBe(0)
    })

    test('space', () => {
      const str = ' '
      expect(encode(str)).toEqual(result.space)
      expect(decode(encode(str))).toEqual(str)
      expect(isWithinTokenLimit(str, 3)).toBe(1)
      expect(isWithinTokenLimit(str, 0)).toBe(false)
    })

    test('tab', () => {
      const str = '\t'
      expect(encode(str)).toEqual(result.tab)
      expect(decode(encode(str))).toEqual(str)
    })

    test('simple text', () => {
      const str = 'This is some text'
      expect(encode(str)).toEqual(result[str])
      expect(decode(encode(str))).toEqual(str)
      expect(isWithinTokenLimit(str, 3)).toBe(false)
      expect(isWithinTokenLimit(str, 5)).toBe(result[str].length)
    })

    test('multi-token word', () => {
      const str = 'indivisible'
      expect(encode(str)).toEqual(result.indivisible)
      expect(decode(encode(str))).toEqual(str)
      expect(isWithinTokenLimit(str, 3)).toBe(result.indivisible.length)
    })

    test('emojis', () => {
      const str = 'hello 👋 world 🌍'
      expect(encode(str)).toEqual(result[str])
      expect(decode(encode(str))).toEqual(str)
      expect(isWithinTokenLimit(str, 4)).toBe(false)
      expect(isWithinTokenLimit(str, 400)).toBe(result[str].length)
    })

    test('keeps contractions intact in o200k encodings', () => {
      if (encodingName !== 'o200k_base' && encodingName !== 'o200k_harmony') {
        return
      }

      const str = "What's"
      expect(encode(str)).toEqual([45_350])
    })

    test('decode token-by-token via generator', () => {
      const str = 'hello 👋 world 🌍'
      const generator = decodeGenerator(result[str])
      result.decodedHelloWorldTokens.forEach((token: string) => {
        expect(generator.next().value).toBe(token)
      })
    })

    test('encodes and decodes special tokens', () => {
      const str = `hello ${EndOfText} world`
      const encoded = encode(str, {
        allowedSpecial: ALL_SPECIAL_TOKENS,
      })
      expect(decode(encoded)).toEqual(str)
    })

    test('isWithinTokenLimit handles special tokens when allowed', () => {
      const str = `hello ${EndOfText} world`
      expect(() => isWithinTokenLimit(str, 100)).toThrowError(
        /Disallowed special token found/,
      )

      const allowedCount = isWithinTokenLimit(str, 100, {
        allowedSpecial: ALL_SPECIAL_TOKENS,
      })

      expect(allowedCount).toBe(
        encode(str, { allowedSpecial: ALL_SPECIAL_TOKENS }).length,
      )
    })

    test('countTokens handles special tokens when allowed', () => {
      const str = `hello ${EndOfText} world`
      expect(() => countTokens(str)).toThrowError(
        /Disallowed special token found/,
      )

      expect(countTokens(str, { allowedSpecial: ALL_SPECIAL_TOKENS })).toBe(
        encode(str, { allowedSpecial: ALL_SPECIAL_TOKENS }).length,
      )
    })

    async function* getHelloWorldTokensAsync() {
      const str = 'hello 👋 world 🌍'
      for (const token of result[str]) {
        yield await Promise.resolve(token)
      }
    }

    test('decode token-by-token via async generator', async () => {
      const generator = decodeAsyncGenerator(getHelloWorldTokensAsync())
      const decoded = [...result.decodedHelloWorldTokens]
      for await (const value of generator) {
        expect(value).toEqual(decoded.shift())
      }
    })

    test('properties of Object', () => {
      const str = 'toString constructor hasOwnProperty valueOf'

      expect(encode(str)).toEqual(result[str])
      expect(decode(encode(str))).toEqual(str)
    })

    test('text with commas', () => {
      const str = 'hello, I am a text, and I have commas. a,b,c'
      expect(decode(encode(str))).toEqual(str)
      expect(encode(str)).toStrictEqual(result[str])
      expect(isWithinTokenLimit(str, result[str].length - 1)).toBe(false)
      expect(isWithinTokenLimit(str, 300)).toBe(result[str].length)
    })
  })

  if (testPlans[encodingName].length > 0) {
    describe('test plan', () => {
      testPlans[encodingName].forEach(({ sample, encoded }) => {
        test(`encodes ${sample}`, () => {
          expect(encode(sample)).toEqual(encoded)
        })
        test(`decodes ${sample}`, () => {
          expect(decode(encoded)).toEqual(sample)
        })
      })
    })
  }
})

const chatModelNames = Object.keys(chatModelParams) as readonly ChatModelName[]

const exampleMessages: ChatMessage[] = [
  {
    role: 'system',
    content:
      'You are a helpful, pattern-following assistant that translates corporate jargon into plain English.',
  },
  {
    role: 'system',
    name: 'example_user',
    content: 'New synergies will help drive top-line growth.',
  },
  {
    role: 'system',
    name: 'example_assistant',
    content: 'Things working well together will increase revenue.',
  },
  {
    role: 'system',
    name: 'example_user',
    content:
      "Let's circle back when we have more bandwidth to touch base on opportunities for increased leverage.",
  },
  {
    role: 'system',
    name: 'example_assistant',
    content: "Let's talk later when we're less busy about how to do better.",
  },
  {
    role: 'user',
    content:
      "This late pivot means we don't have time to boil the ocean for the client deliverable.",
  },
] as const

describe.each(['gpt-3.5-turbo', 'gpt-4o', 'gpt-oss-20b'])(
  '%s explicit disallowed chat specials',
  async (modelName) => {
    const encoding: GptEncoding = await import(`./model/${modelName}.ts`).then(
      (mod) => mod.default,
    )
    describe.each(explicitDisallowedPolicies)(
      'explicit disallowed chat specials: %s',
      (_, options) => {
        const chat = [
          { role: 'user', content: `a${EndOfText}b` },
        ] satisfies ChatMessage[]
        test.each([
          ['encodeChat', () => encoding.encodeChat(chat, undefined, options)],
          [
            'encodeChatGenerator',
            () => [...encoding.encodeChatGenerator(chat, undefined, options)],
          ],
          ['countTokens', () => encoding.countTokens(chat, options)],
          [
            'isWithinTokenLimit',
            () => encoding.isWithinTokenLimit(chat, 100, options),
          ],
        ] as const)('%s rejects a forbidden literal', (_, run) => {
          expect(run).toThrowError(/Disallowed special token found/)
        })
      },
    )
  },
)

test.each(['gpt-3.5-0301', 'gpt-4o'] as const)(
  '%s omits the entire assistant prefix when priming is disabled',
  async (modelName) => {
    const encoding: GptEncoding = (await import(`./model/${modelName}.ts`))
      .default
    const { roleSeparator, messageSeparator } = chatModelParams[modelName]
    const options = { primeWithAssistantResponse: '' }
    const chat = [{ role: 'user', content: 'Hello' }]

    expect(encoding.encodeChat([], undefined, options)).toEqual([])
    const tokens = encoding.encodeChat(chat, undefined, options)
    expect(encoding.decode(tokens)).toBe(
      `<|im_start|>user${roleSeparator}Hello<|im_end|>${messageSeparator}`,
    )
  },
)

describe.each(chatModelNames)('%s', async (modelName) => {
  const encoding: GptEncoding = await import(`./model/${modelName}.ts`).then(
    (mod) => mod.default,
  )
  const encodedExampleChat = encoding.encodeChat(exampleMessages)
  const expectedEncodedLength = encodedExampleChat.length

  describe('chat functionality', () => {
    test('encodes a chat correctly', () => {
      expect(encodedExampleChat).toHaveLength(expectedEncodedLength)
      expect(encodedExampleChat).toMatchSnapshot()

      const decoded = encoding.decode(encodedExampleChat)
      expect(decoded).toMatchSnapshot()
    })

    test('isWithinTokenLimit: false', () => {
      const isWithinTokenLimit = encoding.isWithinTokenLimit(
        exampleMessages,
        50,
      )
      expect(isWithinTokenLimit).toBe(false)
    })
    test('isWithinTokenLimit: true (number)', () => {
      const isWithinTokenLimit = encoding.isWithinTokenLimit(
        exampleMessages,
        expectedEncodedLength,
      )
      expect(isWithinTokenLimit).toBe(expectedEncodedLength)
    })

    test('isWithinTokenLimit allows special tokens in chat when configured', () => {
      const chatWithSpecial = [
        { role: 'user', content: `Hello ${EndOfText} world` },
      ] satisfies ChatMessage[]

      expect(() =>
        encoding.isWithinTokenLimit(chatWithSpecial, 100),
      ).toThrowError(/Disallowed special token found/)

      const allowedCount = encoding.isWithinTokenLimit(chatWithSpecial, 100, {
        allowedSpecial: ALL_SPECIAL_TOKENS,
      })

      const encoded = encoding.encodeChat(chatWithSpecial, undefined, {
        allowedSpecial: ALL_SPECIAL_TOKENS,
      })

      expect(allowedCount).toBe(encoded.length)
    })

    test('countTokens allows special tokens in chat when configured', () => {
      const chatWithSpecial = [
        { role: 'user', content: `Hello ${EndOfText} world` },
      ] satisfies ChatMessage[]

      expect(() => encoding.countTokens(chatWithSpecial)).toThrowError(
        /Disallowed special token found/,
      )

      expect(
        encoding.countTokens(chatWithSpecial, {
          allowedSpecial: ALL_SPECIAL_TOKENS,
        }),
      ).toBe(
        encoding.encodeChat(chatWithSpecial, undefined, {
          allowedSpecial: ALL_SPECIAL_TOKENS,
        }).length,
      )
    })
  })
})

describe('estimateCost functionality', async () => {
  const gpt4oEncoding = await import(`./model/gpt-4o.js`).then(
    (mod) => mod.default,
  )
  const gpt35Encoding = await import(`./model/gpt-3.5-turbo.js`).then(
    (mod) => mod.default,
  )

  test('estimates cost correctly for gpt-4o model', () => {
    const tokenCount = 1_000
    const cost = gpt4oEncoding.estimateCost(tokenCount)

    expect(cost).toMatchInlineSnapshot(`
      {
        "batch": {
          "cached_input": undefined,
          "cached_output": undefined,
          "input": 0.005,
          "output": 0.015,
        },
        "main": {
          "cached_input": undefined,
          "cached_output": undefined,
          "input": 0.01,
          "output": 0.03,
        },
      }
    `)
  })

  test('estimates cost correctly for gpt-3.5-turbo model', () => {
    const tokenCount = 1_000
    const cost = gpt35Encoding.estimateCost(tokenCount)
    expect(cost).toMatchInlineSnapshot(`
      {
        "batch": {
          "cached_input": undefined,
          "cached_output": undefined,
          "input": 0.00025,
          "output": 0.00075,
        },
        "main": {
          "cached_input": undefined,
          "cached_output": undefined,
          "input": 0.0005,
          "output": 0.0015,
        },
      }
    `)
  })

  test('allows overriding model name', () => {
    const tokenCount = 1_000
    // Use gpt-4o encoding but override with gpt-3.5-turbo model name
    const cost = gpt4oEncoding.estimateCost(tokenCount, models['gpt-3.5-turbo'])
    expect(cost).toMatchInlineSnapshot(`
      {
        "batch": {
          "cached_input": undefined,
          "cached_output": undefined,
          "input": 0.00025,
          "output": 0.00075,
        },
        "main": {
          "cached_input": undefined,
          "cached_output": undefined,
          "input": 0.0005,
          "output": 0.0015,
        },
      }
    `)
  })

  test('throws error when model name is not provided', () => {
    const encoding = GptEncoding.getEncodingApi('cl100k_base', resolveEncoding)
    const tokenCount = 1_000

    // No model name was provided during initialization or function call
    expect(() => encoding.estimateCost(tokenCount)).toThrow(
      'Model spec must be provided either during initialization or passed in to the method.',
    )
  })

  test('only includes properties that exist for the model', () => {
    // Find a model that only has input cost but no output cost
    const modelWithInputOnly = Object.entries(models).find(
      ([_, model]) =>
        'price_data' in model &&
        model.price_data?.main?.input !== undefined &&
        (!('output' in model.price_data.main) ||
          model.price_data?.main?.output === undefined),
    )

    if (modelWithInputOnly) {
      const [modelName] = modelWithInputOnly
      const cost = gpt4oEncoding.estimateCost(
        1_000,
        models[modelName as ModelName],
      )

      expect(cost.main?.input).toBeDefined()
      expect(cost.main?.output).toBeUndefined()
    } else {
      // Skip test if we can't find an appropriate model
      console.log('Skipping test: no model with input-only cost found')
    }
  })
})

function loadTestPlans() {
  const testPlanPath = path.join(__dirname, '../data/TestPlans.txt')
  const testPlanData = fs.readFileSync(testPlanPath, 'utf8')
  const tests: Record<
    EncodingName,
    { sample: string; encoded: readonly number[] }[]
  > = {
    cl100k_base: [],
    gpt2: [],
    p50k_base: [],
    p50k_edit: [],
    r50k_base: [],
    o200k_base: [],
    o200k_harmony: [],
  }
  testPlanData.split('\n\n').forEach((testPlan) => {
    const [encodingNameLine, sampleLine, encodedLine] = testPlan.split('\n')
    if (!encodingNameLine || !sampleLine || !encodedLine) return
    const encodingName = encodingNameLine.split(': ')[1] as EncodingName
    tests[encodingName].push({
      sample: sampleLine.split(': ').slice(1).join(': ') ?? '',
      encoded: JSON.parse(encodedLine.split(': ')[1] ?? '[]'),
    })
  })
  return tests
}
