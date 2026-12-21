import { describe, expect, test } from "bun:test"
import { associateRecordedSkill, type SkillPair, type SkillPhase, type SkillReceipt } from "../src/retained-skill-association.js"

describe("associateRecordedSkill", () => {
  const pair: SkillPair = {
    messageId: "message", callId: "call", finishStatus: "completed", finishSeq: 20,
    agent: "worker", actionId: "action", nodeId: "node", workScope: { reason: "task", detail: ["x"] },
  }
  const phases: SkillPhase[] = [
    { messageId: "message", callId: "call", phase: "started" },
    { messageId: "message", callId: "call", phase: "finished" },
  ]
  const receipt: SkillReceipt = {
    messageId: "message", callId: "call", seq: 21, skillId: "review-skill",
    agent: "worker", actionId: "action", nodeId: "node", workScope: { detail: ["x"], reason: "task" },
  }
  const associate = (p = phases, pairs = [pair], receipts = [receipt]) =>
    associateRecordedSkill(p, pairs, receipts).get(JSON.stringify(["message", "call"]))

  test("associates a unique later receipt with a singleton exact pair", () => {
    expect(associate()).toBe("review-skill")
  })

  test("does not label an errored phase pair or a receipt that precedes its finish", () => {
    expect(associate(phases, [{ ...pair, finishStatus: "error" }])).toBeUndefined()
    expect(associate(phases, [pair], [{ ...receipt, seq: pair.finishSeq }])).toBeUndefined()
  })

  test("rejects duplicate receipts even when their contents are identical", () => {
    expect(associate(phases, [pair], [receipt, receipt])).toBeUndefined()
  })

  test("rejects a competing orphan finish for the same exact key", () => {
    expect(associate([...phases, { messageId: "message", callId: "call", phase: "finished" }])).toBeUndefined()
  })

  test("rejects ambiguous exact pairs", () => {
    expect(associate(phases, [pair, pair])).toBeUndefined()
  })
})
