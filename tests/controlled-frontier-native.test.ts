import { expect, test } from "bun:test"
import { resolveControlledFrontier } from "../src/controlled-frontier.js"

test("resolves supported acts only through explicit succession", () => {
  const a = { id: "a", disposition: "accept" as const, predecessors: [] }
  const b = { id: "b", disposition: "dismiss" as const, predecessors: [] }
  expect(resolveControlledFrontier([a])).toEqual({ state: "resolved", act: a })
  expect(resolveControlledFrontier([a, b]).state).toBe("unknown")
  const successor = { ...b, predecessors: ["a"] }
  expect(resolveControlledFrontier([a, successor])).toEqual({ state: "resolved", act: successor })
  const final = { id: "c", disposition: "accept" as const, predecessors: ["b"] }
  expect(resolveControlledFrontier([final, a, successor])).toEqual({ state: "resolved", act: final })
  expect(resolveControlledFrontier([a, successor, { ...final, predecessors: ["a"] }]).state).toBe("unknown")
  expect(resolveControlledFrontier([{ ...a, predecessors: ["b"] }, successor]).state).toBe("unknown")
  expect(resolveControlledFrontier([a, { ...successor, predecessors: ["missing"] }]).state).toBe("unknown")
  expect(resolveControlledFrontier([a, a]).state).toBe("unknown")
  expect(resolveControlledFrontier([]).state).toBe("uncovered")
})
