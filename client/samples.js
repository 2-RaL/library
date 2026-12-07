export const samples = [
  ['Kitab', 'Azərbaycan ədəbiyyatına giriş', 'Ədəbiyyat', 'Azərbaycan ədəbiyyatının əsas dövrləri və janrları haqqında giriş.'],
  ['Tezis', 'Rəqəmsal arxivlərin idarə edilməsi', 'İnformasiya sistemləri', 'Elektron sənədlərin təsnifatı, saxlanması və axtarışı.'],
  ['Jurnal', 'Aqrar tədqiqatlar', 'Kənd təsərrüfatı', 'Aqrar iqtisadiyyat və kənd təsərrüfatı üzrə tematik buraxılış nümunəsi.'],
  ['Məqalə', 'Süni intellekt və sosial xidmətlər', 'Süni intellekt', 'Süni intellektin sosial xidmətlərin effektivliyinə və əlçatanlığına təsiri.']
].map(([type,title,topic,summary],index) => ({type,title,topic,summary,year:index%2===0?'2025':'2026',issn:type==='Jurnal'?'2708-1234':'',thesisNumber:index===1?'T-001':'',sample:true}));
