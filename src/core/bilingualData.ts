export type CourseDirection = 'en-it' | 'it-en';
export type DirectionMode = 'auto' | CourseDirection;

export type LessonType =
  | 'translate_text'
  | 'word_bank'
  | 'multiple_choice'
  | 'match_pairs'
  | 'fill_blank'
  | 'listening_text'
  | 'unknown_or_custom'
  | 'story_mode';

export type LexiconCategory =
  | 'Kustom'
  | 'Auto-Learn'
  | 'Salam'
  | 'Makanan'
  | 'Sehari-hari'
  | 'Perjalanan'
  | 'Keluarga'
  | 'Waktu & Kerja'
  | 'Kata Kerja'
  | 'Tata Bahasa';

export interface LexiconEntry {
  id: string;
  en: string;
  it: string;
  category: LexiconCategory;
  grammarNote: string;
  alternativesEn?: string[];
  alternativesIt?: string[];
  isCustom?: boolean;
  isAutoLearned?: boolean;
}

export interface LessonChallenge {
  id: string;
  direction: CourseDirection;
  type: LessonType;
  typeLabel: string;
  instruction: string;
  prompt: string;
  promptLang: 'en' | 'it';
  targetLang: 'en' | 'it';
  /** True when Duolingo requires typing into a text input/textarea */
  isTextInput: boolean;
  /** Available word tiles for word_bank */
  wordBank?: string[];
  /** Multiple choice options */
  choices?: string[];
  /** Unordered left & right columns for match_pairs */
  leftColumn?: string[];
  rightColumn?: string[];
  /** Sentence with ___ placeholder for fill_blank */
  sentenceTemplate?: string;
  /** Audio text spoken in listening_text */
  audioText?: string;
  /** Story title and preceding dialogue lines for Duolingo Story Mode */
  storyTitle?: string;
  storyLines?: Array<{ speaker: string; text: string; translation?: string }>;
  /** Context label for unit */
  unitLabel: string;
}

export const LESSON_TYPE_LABELS: Record<LessonType, string> = {
  translate_text: 'Isian Teks',
  word_bank: 'Susun Kata',
  multiple_choice: 'Pilihan Ganda',
  match_pairs: 'Pasangkan Kata',
  fill_blank: 'Lengkapi Kalimat',
  listening_text: 'Latihan Mendengar',
  unknown_or_custom: 'Soal Baru / AI',
  story_mode: 'Mode Story',
};

export const BILINGUAL_LEXICON: LexiconEntry[] = [
  // Salam & Perkenalan
  {
    id: 'lex-1',
    en: 'Good morning, how are you?',
    it: 'Buongiorno, come stai?',
    alternativesIt: ['Buongiorno, come sta?'],
    category: 'Salam',
    grammarNote: '"Buongiorno" digunakan dari pagi hingga sore. "Come stai?" bersifat informal (kamu).',
  },
  {
    id: 'lex-2',
    en: 'Good evening',
    it: 'Buonasera',
    category: 'Salam',
    grammarNote: 'Digunakan mulai menjelang petang hingga malam sebagai sapaan sopan.',
  },
  {
    id: 'lex-3',
    en: 'Nice to meet you',
    it: 'Piacere di conoscerti',
    alternativesIt: ['Piacere'],
    category: 'Salam',
    grammarNote: '"Conoscerti" menggabungkan kata kerja "conoscere" + kata ganti objek "-ti" (kamu).',
  },
  {
    id: 'lex-4',
    en: 'Thank you very much',
    it: 'Grazie mille',
    alternativesEn: ['Thanks a lot'],
    category: 'Salam',
    grammarNote: 'Secara harfiah berarti "seribu terima kasih", sangat umum di Italia.',
  },
  {
    id: 'lex-5',
    en: 'See you tomorrow',
    it: 'A domani',
    category: 'Salam',
    grammarNote: 'Preposisi "a" + penunjuk waktu digunakan untuk perpisahan singkat.',
  },
  {
    id: 'lex-22',
    en: 'My name is Marco',
    it: 'Mi chiamo Marco',
    category: 'Salam',
    grammarNote: '"Chiamarsi" adalah kata kerja refleksif; "mi chiamo" secara harfiah berarti "saya memanggil diri saya".',
  },
  {
    id: 'lex-23',
    en: 'Where are you from?',
    it: 'Di dove sei?',
    alternativesIt: ['Di dov\'è?'],
    category: 'Salam',
    grammarNote: 'Preposisi "di" diletakkan di awal pertanyaan untuk menanyakan asal tempat.',
  },
  {
    id: 'lex-24',
    en: 'I do not understand',
    it: 'Non capisco',
    alternativesEn: ['I don\'t understand'],
    category: 'Salam',
    grammarNote: 'Kalimat negatif dalam bahasa Italia cukup menambahkan "non" tepat sebelum kata kerja.',
  },
  {
    id: 'lex-25',
    en: 'Can you speak more slowly?',
    it: 'Puoi parlare più lentamente?',
    alternativesIt: ['Può parlare più lentamente?'],
    category: 'Salam',
    grammarNote: '"Più" (lebih) diletakkan sebelum kata keterangan "lentamente" (dengan pelan).',
  },

  // Makanan & Minuman
  {
    id: 'lex-7',
    en: 'I drink water and eat an apple',
    it: 'Io bevo acqua e mangio una mela',
    alternativesIt: ['Bevo acqua e mangio una mela'],
    category: 'Makanan',
    grammarNote: 'Subjek "io" opsional dalam bahasa Italia karena akhiran "-o" pada "bevo" dan "mangio" sudah menunjukkan orang pertama tunggal.',
  },
  {
    id: 'lex-8',
    en: 'A coffee with milk, please',
    it: 'Un caffè con latte, per favore',
    alternativesIt: ['Un caffè macchiato, per favore'],
    category: 'Makanan',
    grammarNote: 'Kata benda berakhiran vokal beraksen seperti "caffè" tidak berubah bentuk di jamak.',
  },
  {
    id: 'lex-9',
    en: 'The bread is fresh',
    it: 'Il pane è fresco',
    category: 'Makanan',
    grammarNote: '"Pane" bersifat maskulin tunggal sehingga memakai artikel "il" dan kata sifat "fresco".',
  },
  {
    id: 'lex-10',
    en: 'We eat pasta for dinner',
    it: 'Noi mangiamo la pasta a cena',
    alternativesIt: ['Mangiamo la pasta a cena'],
    category: 'Makanan',
    grammarNote: 'Konjugasi "mangiare" untuk "noi" (kami) selalu berakhiran "-iamo" → "mangiamo".',
  },
  {
    id: 'lex-11',
    en: 'The red apple',
    it: 'La mela rossa',
    category: 'Makanan',
    grammarNote: 'Dalam bahasa Italia, kata sifat warna ("rossa") diletakkan setelah kata benda dan menyesuaikan gender feminin.',
  },
  {
    id: 'lex-12',
    en: 'The water',
    it: 'L\'acqua',
    category: 'Makanan',
    grammarNote: 'Artikel "la" disingkat menjadi "l\'" di depan kata benda yang diawali huruf vokal.',
  },
  {
    id: 'lex-26',
    en: 'The bill, please',
    it: 'Il conto, per favore',
    category: 'Makanan',
    grammarNote: '"Conto" adalah kata benda maskulin tunggal untuk tagihan restoran.',
  },
  {
    id: 'lex-27',
    en: 'I would like a glass of water',
    it: 'Vorrei un bicchiere d\'acqua',
    category: 'Makanan',
    grammarNote: '"Vorrei" (bentuk kondisional dari "volere") jauh lebih sopan daripada "voglio".',
  },
  {
    id: 'lex-28',
    en: 'The pizza is very good',
    it: 'La pizza è molto buona',
    category: 'Makanan',
    grammarNote: '"Buona" menyesuaikan gender feminin dari "la pizza".',
  },

  // Sehari-hari
  {
    id: 'lex-13',
    en: 'The boy reads a book',
    it: 'Il ragazzo legge un libro',
    category: 'Sehari-hari',
    grammarNote: '"Leggere" adalah kata kerja berakhiran "-ere"; bentuk orang ketiga tunggalnya adalah "legge".',
  },
  {
    id: 'lex-14',
    en: 'She speaks Italian and English',
    it: 'Lei parla italiano e inglese',
    alternativesIt: ['Parla italiano e inglese'],
    category: 'Sehari-hari',
    grammarNote: 'Nama bahasa dalam bahasa Italia ditulis dengan huruf kecil ("italiano", "inglese").',
  },
  {
    id: 'lex-15',
    en: 'I live in a small house',
    it: 'Vivo in una piccola casa',
    alternativesIt: ['Io vivo in una piccola casa', 'Abito in una casa piccola'],
    category: 'Sehari-hari',
    grammarNote: '"Piccola" sering mendahului kata benda untuk memberi penekanan hangat, dan tetap feminin mengikuti "casa".',
  },
  {
    id: 'lex-16',
    en: 'My dog is very friendly',
    it: 'Il mio cane è molto amichevole',
    category: 'Sehari-hari',
    grammarNote: 'Kata ganti kepemilikan ("mio") umumnya didahului artikel definitif ("il mio cane").',
  },
  {
    id: 'lex-17',
    en: 'They study every day',
    it: 'Loro studiano ogni giorno',
    alternativesIt: ['Studiano ogni giorno'],
    category: 'Sehari-hari',
    grammarNote: '"Ogni" (setiap) selalu diikuti kata benda bentuk tunggal ("giorno", bukan "giorni").',
  },
  {
    id: 'lex-18',
    en: 'Today is a beautiful day',
    it: 'Oggi è una bella giornata',
    alternativesIt: ['Oggi è un bel giorno'],
    category: 'Sehari-hari',
    grammarNote: '"Giornata" menekankan keseluruhan rentang hari atau suasananya.',
  },
  {
    id: 'lex-29',
    en: 'It is raining today',
    it: 'Oggi piove',
    alternativesIt: ['Piove oggi'],
    category: 'Sehari-hari',
    grammarNote: 'Kata kerja cuaca seperti "piove" (hujan) tidak membutuhkan kata ganti subjek seperti "it" di bahasa Inggris.',
  },
  {
    id: 'lex-30',
    en: 'I am reading the newspaper',
    it: 'Sto leggendo il giornale',
    alternativesIt: ['Leggo il giornale'],
    category: 'Sehari-hari',
    grammarNote: '"Stare + gerundio" ("sto leggendo") dipakai khusus untuk aksi yang sedang berlangsung saat ini juga.',
  },

  // Keluarga
  {
    id: 'lex-31',
    en: 'My sister lives in Milan',
    it: 'Mia sorella vive a Milano',
    alternativesIt: ['Mia sorella abita a Milano'],
    category: 'Keluarga',
    grammarNote: 'Anggota keluarga tunggal dengan kata ganti milik ("mia sorella", "mio fratello") tidak memakai artikel definitif.',
  },
  {
    id: 'lex-32',
    en: 'Our family is very big',
    it: 'La nostra famiglia è molto grande',
    category: 'Keluarga',
    grammarNote: '"Famiglia" adalah kata benda kolektif feminin tunggal sehingga memakai "la nostra".',
  },
  {
    id: 'lex-33',
    en: 'My brother works in a hospital',
    it: 'Mio fratello lavora in un ospedale',
    category: 'Keluarga',
    grammarNote: '"Ospedale" adalah maskulin berawalan vokal; artikel tak tentu untuknya tetap "un" (tanpa apostrof).',
  },

  // Perjalanan
  {
    id: 'lex-6',
    en: 'Excuse me, where is the station?',
    it: 'Scusi, dov\'è la stazione?',
    alternativesIt: ['Mi scusi, dov\'è la stazione?'],
    category: 'Perjalanan',
    grammarNote: '"Dov\'è" adalah kontraksi wajib dari "dove" + "è". "Stazione" berjenis feminin (la).',
  },
  {
    id: 'lex-19',
    en: 'The train leaves at eight',
    it: 'Il treno parte alle otto',
    category: 'Perjalanan',
    grammarNote: 'Menyebut jam memakai preposisi artikulatif "alle" (a + le) kecuali jam satu ("all\'una").',
  },
  {
    id: 'lex-20',
    en: 'I need a ticket to Rome',
    it: 'Ho bisogno di un biglietto per Roma',
    category: 'Perjalanan',
    grammarNote: 'Ungkapan "avere bisogno di" (membutuhkan) selalu memakai kata kerja bantu "avere" (ho).',
  },
  {
    id: 'lex-21',
    en: 'The hotel is near the square',
    it: 'L\'albergo è vicino alla piazza',
    alternativesIt: ['L\'hotel è vicino alla piazza'],
    category: 'Perjalanan',
    grammarNote: '"Vicino a" bergabung dengan artikel "la" menjadi "alla piazza".',
  },
  {
    id: 'lex-34',
    en: 'How much does this ticket cost?',
    it: 'Quanto costa questo biglietto?',
    category: 'Perjalanan',
    grammarNote: '"Quanto costa" dipakai untuk benda tunggal; untuk jamak gunakan "quanto costano".',
  },
  {
    id: 'lex-35',
    en: 'Turn left at the corner',
    it: 'Gira a sinistra all\'angolo',
    alternativesIt: ['Giri a sinistra all\'angolo'],
    category: 'Perjalanan',
    grammarNote: '"All\'angolo" adalah gabungan "a" + "l\'angolo" (maskulin berawalan vokal).',
  },

  // Waktu & Kerja
  {
    id: 'lex-36',
    en: 'What time is it?',
    it: 'Che ore sono?',
    alternativesIt: ['Che ora è?'],
    category: 'Waktu & Kerja',
    grammarNote: 'Keduanya benar dan umum; "Che ore sono?" sedikit lebih sering dipakai dalam percakapan harian.',
  },
  {
    id: 'lex-37',
    en: 'I work from Monday to Friday',
    it: 'Lavoro dal lunedì al venerdì',
    alternativesIt: ['Lavoro da lunedì a venerdì'],
    category: 'Waktu & Kerja',
    grammarNote: 'Nama hari dalam bahasa Italia ditulis huruf kecil dan umumnya maskulin (kecuali "la domenica").',
  },
  {
    id: 'lex-38',
    en: 'We have a meeting this afternoon',
    it: 'Abbiamo una riunione questo pomeriggio',
    category: 'Waktu & Kerja',
    grammarNote: '"Abbiamo" adalah bentuk "noi" dari kata kerja tak beraturan "avere".',
  },

  // Kosakata satuan untuk Match Pairs & komposisi kata
  { id: 'w-1', en: 'apple', it: 'mela', category: 'Makanan', grammarNote: 'Kata benda feminin (la mela).' },
  { id: 'w-2', en: 'water', it: 'acqua', category: 'Makanan', grammarNote: 'Kata benda feminin diawali vokal (l\'acqua).' },
  { id: 'w-3', en: 'bread', it: 'pane', category: 'Makanan', grammarNote: 'Kata benda maskulin (il pane).' },
  { id: 'w-4', en: 'milk', it: 'latte', category: 'Makanan', grammarNote: 'Kata benda maskulin (il latte).' },
  { id: 'w-5', en: 'coffee', it: 'caffè', category: 'Makanan', grammarNote: 'Kata benda maskulin (il caffè).' },
  { id: 'w-6', en: 'book', it: 'libro', category: 'Sehari-hari', grammarNote: 'Kata benda maskulin (il libro).' },
  { id: 'w-7', en: 'house', it: 'casa', category: 'Sehari-hari', grammarNote: 'Kata benda feminin (la casa).' },
  { id: 'w-8', en: 'station', it: 'stazione', category: 'Perjalanan', grammarNote: 'Kata benda feminin berakhiran -zione (la stazione).' },
  { id: 'w-9', en: 'ticket', it: 'biglietto', category: 'Perjalanan', grammarNote: 'Kata benda maskulin (il biglietto).' },
  { id: 'w-10', en: 'train', it: 'treno', category: 'Perjalanan', grammarNote: 'Kata benda maskulin (il treno).' },
  { id: 'w-11', en: 'morning', it: 'mattina', category: 'Waktu & Kerja', grammarNote: 'Kata benda feminin (la mattina).' },
  { id: 'w-12', en: 'tomorrow', it: 'domani', category: 'Waktu & Kerja', grammarNote: 'Kata keterangan waktu tanpa artikel.' },
  { id: 'w-13', en: 'friend', it: 'amico', alternativesIt: ['amica'], category: 'Keluarga', grammarNote: 'Maskulin: amico, Feminin: amica.' },
  { id: 'w-14', en: 'window', it: 'finestra', category: 'Sehari-hari', grammarNote: 'Kata benda feminin (la finestra).' },
  { id: 'w-15', en: 'street', it: 'strada', category: 'Perjalanan', grammarNote: 'Kata benda feminin (la strada).' },
  { id: 'w-16', en: 'hello', it: 'ciao', category: 'Salam', grammarNote: 'Sapaan informal untuk halo maupun sampai jumpa.' },
  { id: 'w-17', en: 'please', it: 'per favore', category: 'Salam', grammarNote: 'Ungkapan sopan standar di segala situasi.' },
  { id: 'w-18', en: 'thank you', it: 'grazie', category: 'Salam', grammarNote: 'Ucapan terima kasih umum.' },
  { id: 'w-19', en: 'cat', it: 'gatto', category: 'Sehari-hari', grammarNote: 'Kata benda maskulin (il gatto).' },
  { id: 'w-20', en: 'dog', it: 'cane', category: 'Sehari-hari', grammarNote: 'Kata benda maskulin (il cane).' },
  { id: 'w-21', en: 'brother', it: 'fratello', category: 'Keluarga', grammarNote: 'Kata benda maskulin (il fratello).' },
  { id: 'w-22', en: 'sister', it: 'sorella', category: 'Keluarga', grammarNote: 'Kata benda feminin (la sorella).' },
  { id: 'w-23', en: 'cheese', it: 'formaggio', category: 'Makanan', grammarNote: 'Kata benda maskulin (il formaggio).' },
  { id: 'w-24', en: 'airport', it: 'aeroporto', category: 'Perjalanan', grammarNote: 'Maskulin berawalan vokal (l\'aeroporto).' },
  { id: 'w-25', en: 'weather', it: 'tempo', category: 'Sehari-hari', grammarNote: '"Tempo" berarti waktu sekaligus cuaca tergantung konteks.' },

  // Tata Bahasa / Fill-in-the-blank patterns
  {
    id: 'gram-1',
    en: 'Noi ___ la pasta ogni domenica.',
    it: 'mangiamo',
    category: 'Kata Kerja',
    grammarNote: 'Subjek "Noi" (kami) pada kata kerja beraturan -are (mangiare) selalu memakai akhiran -iamo → "mangiamo".',
  },
  {
    id: 'gram-2',
    en: 'Io ___ uno studente di italiano.',
    it: 'sono',
    category: 'Kata Kerja',
    grammarNote: 'Kata kerja "essere" (menjadi/adalah) untuk subjek "Io" berkonjugasi menjadi "sono".',
  },
  {
    id: 'gram-3',
    en: 'She ___ Italian every morning.',
    it: 'studies',
    category: 'Tata Bahasa',
    grammarNote: 'Present simple untuk subjek orang ketiga tunggal ("She") mengubah akhiran -y setelah konsonan menjadi -ies ("studies").',
  },
  {
    id: 'gram-4',
    en: 'They ___ going to the train station.',
    it: 'are',
    category: 'Tata Bahasa',
    grammarNote: 'Kata kerja bantu "to be" untuk subjek jamak "They" adalah "are".',
  },
  {
    id: 'gram-5',
    en: 'Loro ___ a Roma domani.',
    it: 'vanno',
    category: 'Kata Kerja',
    grammarNote: 'Kata kerja tak beraturan "andare" (pergi) untuk "loro" (mereka) berbentuk "vanno".',
  },
];

export const WORD_GLOSSARY_EN_TO_IT: Record<string, string> = {
  i: 'io',
  you: 'tu',
  he: 'lui',
  she: 'lei',
  we: 'noi',
  they: 'loro',
  my: 'mio',
  your: 'tuo',
  our: 'nostro',
  their: 'loro',
  the: 'il',
  a: 'un',
  an: 'una',
  this: 'questo',
  that: 'quello',
  and: 'e',
  or: 'o',
  but: 'ma',
  because: 'perché',
  not: 'non',
  yes: 'sì',
  no: 'no',
  is: 'è',
  am: 'sono',
  are: 'sono',
  was: 'era',
  have: 'ho',
  has: 'ha',
  drink: 'bevo',
  eat: 'mangio',
  reads: 'legge',
  read: 'leggo',
  write: 'scrivo',
  speaks: 'parla',
  speak: 'parlo',
  live: 'vivo',
  lives: 'vive',
  work: 'lavoro',
  works: 'lavora',
  study: 'studio',
  studies: 'studia',
  go: 'vado',
  goes: 'va',
  come: 'vengo',
  want: 'voglio',
  need: 'ho bisogno di',
  like: 'mi piace',
  love: 'amo',
  see: 'vedo',
  know: 'so',
  buy: 'compro',
  open: 'apro',
  close: 'chiudo',
  sleep: 'dormo',
  in: 'in',
  on: 'su',
  at: 'a',
  with: 'con',
  without: 'senza',
  for: 'per',
  to: 'a',
  from: 'da',
  near: 'vicino',
  before: 'prima',
  after: 'dopo',
  always: 'sempre',
  never: 'mai',
  often: 'spesso',
  sometimes: 'qualche volta',
  very: 'molto',
  more: 'più',
  less: 'meno',
  here: 'qui',
  there: 'lì',
  where: 'dove',
  when: 'quando',
  why: 'perché',
  how: 'come',
  who: 'chi',
  what: 'cosa',
  good: 'buono',
  bad: 'cattivo',
  big: 'grande',
  small: 'piccolo',
  new: 'nuovo',
  old: 'vecchio',
  hot: 'caldo',
  cold: 'freddo',
  red: 'rosso',
  blue: 'blu',
  green: 'verde',
  white: 'bianco',
  black: 'nero',
  fresh: 'fresco',
  beautiful: 'bello',
  quiet: 'tranquillo',
  happy: 'felice',
  tired: 'stanco',
  morning: 'mattina',
  afternoon: 'pomeriggio',
  evening: 'sera',
  night: 'notte',
  today: 'oggi',
  tomorrow: 'domani',
  yesterday: 'ieri',
  week: 'settimana',
  month: 'mese',
  year: 'anno',
  time: 'tempo',
  hour: 'ora',
  water: 'acqua',
  apple: 'mela',
  bread: 'pane',
  milk: 'latte',
  coffee: 'caffè',
  tea: 'tè',
  wine: 'vino',
  cheese: 'formaggio',
  pasta: 'pasta',
  pizza: 'pizza',
  sugar: 'zucchero',
  breakfast: 'colazione',
  lunch: 'pranzo',
  dinner: 'cena',
  restaurant: 'ristorante',
  book: 'libro',
  newspaper: 'giornale',
  table: 'tavolo',
  chair: 'sedia',
  window: 'finestra',
  door: 'porta',
  house: 'casa',
  room: 'stanza',
  kitchen: 'cucina',
  city: 'città',
  street: 'strada',
  square: 'piazza',
  museum: 'museo',
  river: 'fiume',
  sea: 'mare',
  mountain: 'montagna',
  park: 'parco',
  school: 'scuola',
  office: 'ufficio',
  hospital: 'ospedale',
  hotel: 'albergo',
  airport: 'aeroporto',
  station: 'stazione',
  train: 'treno',
  bus: 'autobus',
  car: 'macchina',
  ticket: 'biglietto',
  passport: 'passaporto',
  boy: 'ragazzo',
  girl: 'ragazza',
  man: 'uomo',
  woman: 'donna',
  child: 'bambino',
  family: 'famiglia',
  mother: 'madre',
  father: 'padre',
  brother: 'fratello',
  sister: 'sorella',
  friend: 'amico',
  teacher: 'insegnante',
  student: 'studente',
  dog: 'cane',
  cat: 'gatto',
  please: 'per favore',
  thanks: 'grazie',
  hello: 'ciao',
  goodbye: 'arrivederci',
  italian: 'italiano',
  english: 'inglese',
  rome: 'Roma',
  milan: 'Milano',
  one: 'uno',
  two: 'due',
  three: 'tre',
  four: 'quattro',
  five: 'cinque',
  six: 'sei',
  seven: 'sette',
  eight: 'otto',
  nine: 'nove',
  ten: 'dieci',
};

export const WORD_GLOSSARY_IT_TO_EN: Record<string, string> = Object.fromEntries(
  Object.entries(WORD_GLOSSARY_EN_TO_IT).map(([en, it]) => [it.toLowerCase(), en])
);

export const SIMULATOR_LESSONS: Record<CourseDirection, LessonChallenge[]> = {
  'en-it': [
    {
      id: 'en-it-1',
      direction: 'en-it',
      type: 'translate_text',
      typeLabel: LESSON_TYPE_LABELS.translate_text,
      instruction: 'Terjemahkan kalimat ini ke bahasa Italia',
      prompt: 'I drink water and eat an apple',
      promptLang: 'en',
      targetLang: 'it',
      isTextInput: true,
      unitLabel: 'Unit 1 · Makanan & Minuman',
    },
    {
      id: 'en-it-2',
      direction: 'en-it',
      type: 'word_bank',
      typeLabel: LESSON_TYPE_LABELS.word_bank,
      instruction: 'Susun kata untuk menerjemahkan ke bahasa Italia',
      prompt: 'The boy reads a book',
      promptLang: 'en',
      targetLang: 'it',
      isTextInput: false,
      wordBank: ['libro', 'Il', 'un', 'ragazzo', 'mangia', 'legge', 'casa'],
      unitLabel: 'Unit 2 · Aktivitas Harian',
    },
    {
      id: 'en-it-3',
      direction: 'en-it',
      type: 'multiple_choice',
      typeLabel: LESSON_TYPE_LABELS.multiple_choice,
      instruction: 'Pilih terjemahan bahasa Italia yang tepat',
      prompt: 'Excuse me, where is the station?',
      promptLang: 'en',
      targetLang: 'it',
      isTextInput: false,
      choices: [
        'Grazie mille, a domani',
        'Scusi, dov\'è la stazione?',
        'Il treno parte alle otto',
        'L\'albergo è vicino alla piazza',
      ],
      unitLabel: 'Unit 3 · Perjalanan',
    },
    {
      id: 'en-it-4',
      direction: 'en-it',
      type: 'match_pairs',
      typeLabel: LESSON_TYPE_LABELS.match_pairs,
      instruction: 'Pasangkan kata bahasa Inggris dan Italia',
      prompt: 'Cocokkan semua pasangan kata',
      promptLang: 'en',
      targetLang: 'it',
      isTextInput: false,
      leftColumn: ['water', 'bread', 'train', 'window'],
      rightColumn: ['finestra', 'pane', 'treno', 'acqua'],
      unitLabel: 'Unit 3 · Kosakata Inti',
    },
    {
      id: 'en-it-5',
      direction: 'en-it',
      type: 'fill_blank',
      typeLabel: LESSON_TYPE_LABELS.fill_blank,
      instruction: 'Ketik kata kerja Italia yang tepat untuk melengkapi kalimat',
      prompt: 'Noi ___ la pasta ogni domenica.',
      sentenceTemplate: 'Noi ___ la pasta ogni domenica.',
      promptLang: 'it',
      targetLang: 'it',
      isTextInput: true,
      unitLabel: 'Unit 4 · Konjugasi Kata Kerja',
    },
    {
      id: 'en-it-6',
      direction: 'en-it',
      type: 'listening_text',
      typeLabel: LESSON_TYPE_LABELS.listening_text,
      instruction: 'Ketik kalimat bahasa Italia yang kamu dengar',
      prompt: 'Buongiorno, come stai?',
      audioText: 'Buongiorno, come stai?',
      promptLang: 'it',
      targetLang: 'it',
      isTextInput: true,
      unitLabel: 'Unit 1 · Latihan Mendengar',
    },
    {
      id: 'en-it-7',
      direction: 'en-it',
      type: 'unknown_or_custom',
      typeLabel: LESSON_TYPE_LABELS.unknown_or_custom,
      instruction: 'Simulasi soal baru yang belum ada di kamus bawaan (Fallback AI / Kustom)',
      prompt: 'Yesterday we visited a quiet museum near the river before dinner',
      promptLang: 'en',
      targetLang: 'it',
      isTextInput: true,
      unitLabel: 'Unit 7 · Soal Baru & Fallback AI',
    },
    {
      id: 'en-it-8',
      direction: 'it-en',
      type: 'story_mode',
      typeLabel: LESSON_TYPE_LABELS.story_mode,
      instruction: 'Jawab pertanyaan pemahaman berdasarkan dialog Story',
      prompt: 'Why is Lin worried at the restaurant?',
      promptLang: 'en',
      targetLang: 'en',
      isTextInput: false,
      storyTitle: 'Una cena al ristorante',
      storyLines: [
        {
          speaker: 'Narratore',
          text: 'Lin è in un ristorante con sua nonna.',
          translation: 'Lin is at a restaurant with her grandmother.',
        },
        {
          speaker: 'Nonna',
          text: 'Vorrei una pizza e un bicchiere di vino rosso.',
          translation: 'I would like a pizza and a glass of red wine.',
        },
        {
          speaker: 'Lin',
          text: 'Nonna, non hai soldi! Hai dimenticato il portafoglio a casa.',
          translation: 'Grandma, you have no money! You forgot your wallet at home.',
        },
      ],
      choices: [
        'The restaurant is already closed',
        'Her grandmother forgot her wallet and has no money',
        'She does not like pizza or red wine',
      ],
      unitLabel: 'Story · Una cena al ristorante',
    },
  ],
  'it-en': [
    {
      id: 'it-en-1',
      direction: 'it-en',
      type: 'translate_text',
      typeLabel: LESSON_TYPE_LABELS.translate_text,
      instruction: 'Terjemahkan kalimat Italia ini ke bahasa Inggris',
      prompt: 'Lei parla italiano e inglese',
      promptLang: 'it',
      targetLang: 'en',
      isTextInput: true,
      unitLabel: 'Unit 1 · Bahasa & Perkenalan',
    },
    {
      id: 'it-en-2',
      direction: 'it-en',
      type: 'word_bank',
      typeLabel: LESSON_TYPE_LABELS.word_bank,
      instruction: 'Susun kata untuk menerjemahkan ke bahasa Inggris',
      prompt: 'Il treno parte alle otto',
      promptLang: 'it',
      targetLang: 'en',
      isTextInput: false,
      wordBank: ['at', 'train', 'The', 'leaves', 'eight', 'station', 'coffee'],
      unitLabel: 'Unit 2 · Transportasi',
    },
    {
      id: 'it-en-3',
      direction: 'it-en',
      type: 'multiple_choice',
      typeLabel: LESSON_TYPE_LABELS.multiple_choice,
      instruction: 'Pilih terjemahan bahasa Inggris yang benar',
      prompt: 'Ho bisogno di un biglietto per Roma',
      promptLang: 'it',
      targetLang: 'en',
      isTextInput: false,
      choices: [
        'The hotel is near the square',
        'I need a ticket to Rome',
        'Today is a beautiful day',
        'A coffee with milk, please',
      ],
      unitLabel: 'Unit 3 · Perjalanan',
    },
    {
      id: 'it-en-4',
      direction: 'it-en',
      type: 'match_pairs',
      typeLabel: LESSON_TYPE_LABELS.match_pairs,
      instruction: 'Pasangkan kata bahasa Italia dan Inggris',
      prompt: 'Cocokkan semua pasangan kata',
      promptLang: 'it',
      targetLang: 'en',
      isTextInput: false,
      leftColumn: ['mela', 'caffè', 'biglietto', 'strada'],
      rightColumn: ['ticket', 'apple', 'street', 'coffee'],
      unitLabel: 'Unit 3 · Kosakata Inti',
    },
    {
      id: 'it-en-5',
      direction: 'it-en',
      type: 'fill_blank',
      typeLabel: LESSON_TYPE_LABELS.fill_blank,
      instruction: 'Ketik kata kerja bahasa Inggris yang tepat untuk melengkapi kalimat',
      prompt: 'She ___ Italian every morning.',
      sentenceTemplate: 'She ___ Italian every morning.',
      promptLang: 'en',
      targetLang: 'en',
      isTextInput: true,
      unitLabel: 'Unit 4 · Present Simple',
    },
    {
      id: 'it-en-6',
      direction: 'it-en',
      type: 'listening_text',
      typeLabel: LESSON_TYPE_LABELS.listening_text,
      instruction: 'Ketik kalimat bahasa Inggris yang kamu dengar',
      prompt: 'Good morning, how are you?',
      audioText: 'Good morning, how are you?',
      promptLang: 'en',
      targetLang: 'en',
      isTextInput: true,
      unitLabel: 'Unit 1 · Latihan Mendengar',
    },
    {
      id: 'it-en-7',
      direction: 'it-en',
      type: 'unknown_or_custom',
      typeLabel: LESSON_TYPE_LABELS.unknown_or_custom,
      instruction: 'Simulasi soal baru yang belum ada di kamus bawaan (Fallback AI / Kustom)',
      prompt: 'Ieri abbiamo visitato un museo tranquillo vicino al fiume prima di cena',
      promptLang: 'it',
      targetLang: 'en',
      isTextInput: true,
      unitLabel: 'Unit 7 · Soal Baru & Fallback AI',
    },
    {
      id: 'it-en-8',
      direction: 'en-it',
      type: 'story_mode',
      typeLabel: LESSON_TYPE_LABELS.story_mode,
      instruction: 'Pilih jawaban yang tepat sesuai percakapan Story',
      prompt: 'Dove deve andare Marco alle otto?',
      promptLang: 'it',
      targetLang: 'it',
      isTextInput: false,
      storyTitle: 'Il biglietto per Roma',
      storyLines: [
        {
          speaker: 'Narratore',
          text: 'Marco is in a hurry at the hotel.',
          translation: 'Marco ha fretta in albergo.',
        },
        {
          speaker: 'Marco',
          text: 'I need a ticket to Rome. My train leaves at eight!',
          translation: 'Ho bisogno di un biglietto per Roma. Il mio treno parte alle otto!',
        },
        {
          speaker: 'Sofia',
          text: 'Hurry up! The station is near the square.',
          translation: 'Sbrigati! La stazione è vicino alla piazza.',
        },
      ],
      choices: [
        'Al ristorante con sua sorella',
        'Al supermercato vicino al fiume',
        'Alla stazione per prendere il treno per Roma',
      ],
      unitLabel: 'Story · Il biglietto per Roma',
    },
  ],
};

export function getSimulatorLessons(mode: DirectionMode): LessonChallenge[] {
  if (mode === 'en-it' || mode === 'it-en') {
    return SIMULATOR_LESSONS[mode];
  }
  // Mode Otomatis: mensimulasikan pelajaran Duolingo asli yang bergantian EN -> IT dan IT -> EN + Mode Story
  return [
    SIMULATOR_LESSONS['en-it'][0], // 1. Isian Teks (EN -> IT)
    SIMULATOR_LESSONS['it-en'][1], // 2. Susun Kata (IT -> EN)
    SIMULATOR_LESSONS['en-it'][2], // 3. Pilihan Ganda (EN -> IT)
    SIMULATOR_LESSONS['it-en'][3], // 4. Pasangkan Kata (IT -> EN)
    SIMULATOR_LESSONS['en-it'][4], // 5. Lengkapi Kalimat (EN -> IT)
    SIMULATOR_LESSONS['it-en'][5], // 6. Latihan Mendengar (IT -> EN)
    SIMULATOR_LESSONS['en-it'][6], // 7. Soal Baru / AI (auto-detects EN or IT live!)
    SIMULATOR_LESSONS['en-it'][7], // 8. Mode Story (Dialog + Pemahaman Konteks)
  ];
}

