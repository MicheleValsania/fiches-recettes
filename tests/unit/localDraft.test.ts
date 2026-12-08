import assert from "node:assert/strict";
import test from "node:test";

import {
  LEGACY_DRAFT_KEY,
  clearSessionData,
  draftKey,
  purgeLegacyDraft,
  readDraft,
  writeDraft,
} from "../../src/utils/localDraft.ts";

class MemoryStorage {
  private items = new Map<string, string>();
  getItem(key: string) {
    return this.items.has(key) ? this.items.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  keys() {
    return [...this.items.keys()];
  }
}

const campsite = { tenant: { id: "t-camp" }, user: null };
const alice = { tenant: { id: "t-pilot" }, user: { id: "u-alice" } };
const bob = { tenant: { id: "t-pilot" }, user: { id: "u-bob" } };

test("a draft is tied to the organisation and the user", () => {
  assert.equal(draftKey(campsite), "fiches-recettes:draft:t-camp:legacy");
  assert.equal(draftKey(alice), "fiches-recettes:draft:t-pilot:u-alice");
  assert.notEqual(draftKey(alice), draftKey(bob));
});

test("another user on the same browser does not see the draft", () => {
  const storage = new MemoryStorage();
  writeDraft(storage, alice, { title: "Sauce secrète" });
  assert.deepEqual(readDraft(storage, alice), { title: "Sauce secrète" });
  assert.equal(readDraft(storage, bob), null);
  assert.equal(readDraft(storage, campsite), null);
});

test("an unreadable draft is ignored", () => {
  const storage = new MemoryStorage();
  storage.setItem(draftKey(alice), "{pas du json");
  assert.equal(readDraft(storage, alice), null);
});

test("the old shared draft is deleted, never handed to a session", () => {
  const storage = new MemoryStorage();
  storage.setItem(LEGACY_DRAFT_KEY, JSON.stringify({ title: "Fiche du camping" }));
  purgeLegacyDraft(storage);
  assert.equal(storage.getItem(LEGACY_DRAFT_KEY), null);
});

test("logging out removes the user's draft and onboarding, nothing else", () => {
  const storage = new MemoryStorage();
  writeDraft(storage, alice, { title: "A" });
  writeDraft(storage, bob, { title: "B" });
  storage.setItem("fiches-recettes:onboarding:t-pilot:u-alice", "{}");
  storage.setItem("fiches-recettes:lang", "fr");
  clearSessionData(storage, alice);
  assert.equal(readDraft(storage, alice), null);
  assert.equal(storage.getItem("fiches-recettes:onboarding:t-pilot:u-alice"), null);
  assert.deepEqual(readDraft(storage, bob), { title: "B" });
  assert.equal(storage.getItem("fiches-recettes:lang"), "fr");
});

test("a storage that throws does not break the app", () => {
  const broken = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("quota");
    },
    removeItem() {
      throw new Error("denied");
    },
  };
  assert.equal(readDraft(broken, alice), null);
  assert.doesNotThrow(() => writeDraft(broken, alice, { title: "x" }));
  assert.doesNotThrow(() => clearSessionData(broken, alice));
  assert.doesNotThrow(() => purgeLegacyDraft(broken));
});
