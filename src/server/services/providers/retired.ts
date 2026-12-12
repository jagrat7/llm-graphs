import { retiredBoards } from "./retired-data"

/** A removal PR commits the last accepted public rows here, keeping their adapter for revival checks. */
export { retiredBoards }
export const retiredBenchmarks = retiredBoards.map((board) => board.name)
