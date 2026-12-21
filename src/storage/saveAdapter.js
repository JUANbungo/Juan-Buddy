"use strict";
var JBSaveAdapter = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/storage/saveAdapter.ts
  var saveAdapter_exports = {};
  __export(saveAdapter_exports, {
    USE_SERVER_SYNC: () => USE_SERVER_SYNC,
    createSaveAdapter: () => createSaveAdapter
  });
  var USE_SERVER_SYNC = false;
  function defaultStorage() {
    try {
      return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
      return null;
    }
  }
  function createSaveAdapter(key, storage) {
    const target = storage === void 0 ? defaultStorage() : storage;
    return {
      serverSync: USE_SERVER_SYNC,
      load() {
        if (!target) return null;
        try {
          const raw = target.getItem(key);
          if (!raw) return null;
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
          return parsed;
        } catch {
          return null;
        }
      },
      save(value) {
        if (!target) return false;
        try {
          target.setItem(key, JSON.stringify(value));
          return true;
        } catch {
          return false;
        }
      },
      clear() {
        if (!target) return false;
        try {
          target.removeItem(key);
          return true;
        } catch {
          return false;
        }
      }
    };
  }
  return __toCommonJS(saveAdapter_exports);
})();
