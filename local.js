/* Runs only outside claude.ai (for example in VS Code).
   It replaces the online database with this browser's own storage, and treats you
   as the site owner so that the Reviewer tab is available. */
if (!window.claude) window.claude = (() => {
  const KEY = 'qrtrust-db';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const store = load(), watchers = [];
  const doc = path => ({id: path.split('/')[1], exists: path in store, data: () => store[path]});
  const collection = name => ({docs: Object.keys(store).filter(k => k.startsWith(name + '/')).map(doc)});
  const watch = (get, fn) => { watchers.push([get, fn]); fn(get()); };
  const write = async (path, value) => {
    store[path] = value;
    localStorage.setItem(KEY, JSON.stringify(store));
    watchers.forEach(([get, fn]) => fn(get()));
  };
  const db = {
    collection: name => ({onSnapshot: fn => watch(() => collection(name), fn)}),
    doc: path => ({
      onSnapshot: fn => watch(() => doc(path), fn),
      get: async () => doc(path),
      set: value => write(path, value),
      update: value => write(path, {...store[path], ...value})
    })
  };
  return {use: async name => name === 'db' ? db : {id: async () => 'local-user', isOwner: async () => true}};
})();
