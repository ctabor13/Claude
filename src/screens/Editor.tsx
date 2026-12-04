import type { ParsedRecipe } from '../lib/parse'
export function Editor({ id }: { id?: string; draft?: ParsedRecipe }) {
  return <div className="screen-pad"><h1 className="display">Edit {id}</h1></div>
}
