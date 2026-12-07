export const fields = {
  title: 'Kitab/Tezis/Jurnal/Məqalə adı', author: 'Müəllif', advisor: 'Rəhbər',
  topic: 'Mövzu', institution: 'Qurum', year: 'İl', issn: 'ISSN',
  keywords: 'Açar sözlər', summary: 'Xülasə', thesisNumber: 'Jurnalın nömrəsi'
};
export const kinds = ['Kitab', 'Tezis', 'Jurnal', 'Məqalə', 'Digər'];
export const hiddenFieldsByKind = {
  Jurnal: ['author', 'advisor', 'summary']
};
export const isFieldHiddenForKind = (kind, key) => Boolean(hiddenFieldsByKind[kind]?.includes(key));
