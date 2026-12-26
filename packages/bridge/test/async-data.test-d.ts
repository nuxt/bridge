import { describe, expectTypeOf, it } from 'vitest'
import type { Ref } from 'vue'
import { useAsyncData } from '../src/runtime/composables/asyncData'

describe('useAsyncData', () => {
  it('infers data without transform', () => {
    const { data } = useAsyncData(() => Promise.resolve({ foo: 'bar' }))
    expectTypeOf(data).toEqualTypeOf<Ref<{ foo: string } | null>>()

    const { data: cached } = useAsyncData(() => Promise.resolve({ foo: 'bar' }), {
      getCachedData: () => ({ foo: 'baz' })
    })
    expectTypeOf(cached).toEqualTypeOf<Ref<{ foo: string } | null>>()
  })

  it('infers transformed data', () => {
    const { data } = useAsyncData(() => Promise.resolve({ foo: 'bar' }), {
      transform: data => data.foo
    })
    expectTypeOf(data).toEqualTypeOf<Ref<string | null>>()
  })

  it('infers transformed data independently from typed cached data', () => {
    const { data } = useAsyncData(() => Promise.resolve({ foo: 'bar' }), {
      transform: data => data.foo,
      getCachedData: () => 'bar'
    })
    expectTypeOf(data).toEqualTypeOf<Ref<string | null>>()

    const { data: keyed } = useAsyncData('key', () => Promise.resolve({ foo: 'bar' }), {
      transform: data => data.foo,
      getCachedData: () => 'bar'
    })
    expectTypeOf(keyed).toEqualTypeOf<Ref<string | null>>()

    const { data: withDefault } = useAsyncData(() => Promise.resolve({ foo: 'bar' }), {
      transform: data => data.foo,
      getCachedData: () => 'bar',
      default: () => 'default'
    })
    expectTypeOf(withDefault).toEqualTypeOf<Ref<string>>()
  })
})
