/**
 * Whether a message asks for work to be done on files, notes, tasks or apps, in English, Spanish
 * and Catalan. The model router uses it (such work needs a tier that calls tools dependably) and
 * the quick search uses it to offer Iris first, so a command like "move ~/Success to Documents"
 * is carried out rather than looked up as an app. No Node or DOM here.
 */

const plain = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const anyWord = (list: string[], text: string) => new RegExp(String.raw`\b(?:${list.join('|')})\b`).test(text);

// File and app work: an action word and something it works on (or a path, or a file name)
const DO = [
  'move', 'rename', 'delete', 'remove', 'trash', 'create', 'make', 'write', 'save', 'copy', 'list', 'install', 'uninstall', 'open', 'add', 'append', 'find', 'search', 'read', 'show',
  'mueve', 'mover', 'renombra', 'borra', 'elimina', 'crea', 'escribe', 'guarda', 'copia', 'lista', 'instala', 'desinstala', 'abre', 'anade', 'busca', 'lee', 'muestra',
  'mou', 'reanomena', 'esborra', 'escriu', 'desa', 'llista', 'instal.la', 'desinstal.la', 'obre', 'afegeix', 'cerca', 'llegeix', 'mostra',
];
const THING = [
  'files?', 'folders?', 'director(?:y|ies)', 'documents?', 'desktop', 'downloads?', 'notes?', 'tasks?', 'reminders?', 'apps?', 'packages?', 'vram', 'process(?:es)?',
  'archivos?', 'carpetas?', 'directorios?', 'documentos?', 'escritorio', 'descargas', 'notas?', 'tareas?', 'recordatorios?', 'aplicacion(?:es)?', 'paquetes?', 'procesos?',
  'fitxers?', 'directoris?', 'escriptori', 'descarregues', 'tasques?', 'tasca', 'recordatoris?', 'aplicacions?', 'paquets?', 'processos?',
];
const PATH_LIKE = /(?:^|\s)(?:~\/|\.\/|\/[a-z])\S*|\b[\w-]+\.(?:txt|md|pdf|csv|json|docx?|odt|rtf|png|jpe?g)\b/i;

const RELOCATE = new RegExp(String.raw`\b(?:move|rename|mueve|mover|renombra|renombrar|mou|reanomena)\b.+\b(?:to|into|as|a|al|en|cap a|com)\b`);

/**
 * Whether a message asks for something to be done to files, notes, tasks or apps. Those need
 * a model that calls tools dependably (Iris Spark doesn't), whatever else the message is.
 */
export function wantsTools(message: string): boolean {
  const text = plain(message);
  const action = anyWord(DO, text);
  // "rename Success to Victory": moving and renaming say what they are even without a file word
  return (action && (anyWord(THING, text) || PATH_LIKE.test(message))) || RELOCATE.test(text);
}
