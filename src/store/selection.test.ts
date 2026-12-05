import { beforeEach, describe, expect, it } from 'vitest'
import { LIBRARY, createSelection, toggleId } from './selection'

const sel = createSelection()
const st = () => sel.getState()

beforeEach(() => st().clear())

describe('select mode', () => {
  it('starts with the held item and adds the ones tapped after, in order', () => {
    st().start('a')
    st().toggle('c')
    st().toggle('b')
    expect(st()).toMatchObject({ active: true, scope: LIBRARY, ids: ['a', 'c', 'b'] })
    st().toggle('c')
    expect(st().ids).toEqual(['a', 'b'])
  })

  it('holding another item in the same place adds it; elsewhere it starts over', () => {
    st().start('a', 'col:1')
    st().start('b', 'col:1')
    st().start('a', 'col:1')
    expect(st().ids).toEqual(['a', 'b'])
    st().start('z', LIBRARY)
    expect(st()).toMatchObject({ scope: LIBRARY, ids: ['z'] })
  })

  it('can start with nothing picked, and select all', () => {
    st().begin('col:2')
    expect(st()).toMatchObject({ active: true, scope: 'col:2', ids: [] })
    st().setAll(['x', 'y'])
    expect(st()).toMatchObject({ scope: 'col:2', ids: ['x', 'y'] })
  })

  it('clearing for another place leaves this selection alone', () => {
    st().start('a', 'col:1')
    st().clear(LIBRARY)
    expect(st().active).toBe(true)
    st().clear('col:1')
    expect(st()).toMatchObject({ active: false, scope: null, ids: [] })
  })

  it('toggles ids', () => {
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleId(['a', 'b'], 'a')).toEqual(['b'])
  })
})
