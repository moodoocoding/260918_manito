import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceMatchingFailureDetails, matchChoices, validatePairs } from "../lib/rounds/balanceGame.js";

test("validates each participant exactly once and derives the agreement score locally", () => {
  const choices = { a: ["A", "B"], b: ["A", "B"], c: ["A", "A"], d: ["B", "B"] };
  assert.deepEqual(validatePairs([{ a: "a", b: "b", score: 2 }, { a: "c", b: "d", score: 0 }], Object.keys(choices), choices), [
    { a: "a", b: "b", score: 2 }, { a: "c", b: "d", score: 0 },
  ]);
});

test("rejects self pairs, duplicate IDs, omitted IDs, and unknown IDs", () => {
  const choices = { a: ["A"], b: ["B"], c: ["A"], d: ["B"] };
  for (const result of [
    [{ a: "a", b: "a", score: 0 }, { a: "c", b: "d", score: 0 }],
    [{ a: "a", b: "b", score: 0 }, { a: "a", b: "d", score: 0 }],
    [{ a: "a", b: "b", score: 0 }],
    [{ a: "a", b: "x", score: 0 }, { a: "c", b: "d", score: 0 }],
  ]) assert.throws(() => validatePairs(result, Object.keys(choices), choices));
});

const rows = codes => codes.map((code, i) => ({id:String(i),choices:[...code.padEnd(10,"A")]}));
test("chooses the maximum total agreement even when greedy matching loses", () => {
  const input=rows(["AAAA","AAAB","BBAA","ABBB"]);
  const score=(a,b)=>a.choices.filter((c,i)=>c===b.choices[i]).length;
  const result=matchChoices(input).reduce((n,p)=>n+p.score,0);
  assert.equal(result,Math.max(...[1,2,3].map(i=>{
    const [b,c]=input.filter((_,j)=>j!==0 && j!==i);
    return score(input[0],input[i])+score(b,c);
  })));
});
test("pairs all even sizes and remains stable on retries independent of input order",()=>{
 for(let n=2;n<=40;n+=2){
  const input=rows(Array.from({length:n},(_,i)=>((i*171+n)%1024).toString(2).replaceAll("0","A").replaceAll("1","B")));
  const pairs=matchChoices(input);
  assert.equal(pairs.length,n/2);
  assert.deepEqual(matchChoices([...input].reverse()),pairs);
  assert.equal(new Set(pairs.flatMap(p=>[p.a,p.b])).size,n);
 }
});
test("all opposite answers are a valid zero score",()=>{
 assert.equal(matchChoices(rows(["AAAAAAAAAA","BBBBBBBBBB"]))[0].score,0);
});
test("malformed, duplicate, odd and oversized inputs are rejected",()=>{
 for (const value of [[],rows(["A","A","A"]),rows(Array(42).fill("A")),rows(["?","A"]),[...rows(["A"]),...rows(["B"])]]) assert.throws(()=>matchChoices(value));
});
test("failure diagnostics omit entries and credentials",()=>{
 assert.deepEqual(balanceMatchingFailureDetails(new Error("private")),{category:"matching-failed"});
});
