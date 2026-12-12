const notes = new Map(Object.entries({
  "Common Swift": {
    note: "Look high under the eaves in Granton. Common Swifts nest there in summer and return to Africa when the breeding season ends.",
    source: "Granton Community Gardeners",
    url: "https://www.grantoncommunitygardeners.org/nature-in-granton/swift-project",
  },
  Redwing: {
    note: "A thin ‘tseep’ overhead after dark is the Redwing’s flight call. October is a good month to listen for it as these thrushes migrate.",
    source: "BTO",
    url: "https://www.bto.org/sites/default/files/field_craft_bto_news_spring_2020.pdf#page=2",
  },
  "European Robin": {
    note: "The Robin sings to defend its patch even in winter. In towns it can carry on after dark near streetlights.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/robin",
  },
  "Eurasian Blackbird": {
    note: "The Blackbird’s mellow phrases are a familiar sound at dawn and dusk, especially from March to June.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/blackbird",
  },
  "Pink-footed Goose": {
    note: "The honking of Pink-footed Geese marks autumn on the Inner Forth. Through winter the flocks feed in fields and return to the mudflats to spend the night.",
    source: "Inner Forth Futures",
    url: "https://www.innerforthlandscape.co.uk/wildlife/articles/pfg",
  },
  Fieldfare: {
    note: "Fieldfares start arriving in October and roam the UK for berries through winter. They often flock with Redwings and may settle together at dusk.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/fieldfare",
  },
  "Common Chiffchaff": {
    note: "Returning Chiffchaffs bring their two-note ‘chiff-chaff’ song to Britain from March. Some stay through winter, and on sunny February days those birds may already be singing.",
    source: "BTO",
    url: "https://www.bto.org/sites/default/files/bird-table-issue-101-summer-2020.pdf#page=5",
  },
  "Spotted Flycatcher": {
    note: "Spotted Flycatchers return from Africa in late April and early May. Their quiet, high ‘tseep’ and squeaky song are clues in leafy woods and gardens.",
    source: "Woodland Trust",
    url: "https://www.woodlandtrust.org.uk/trees-woods-and-wildlife/animals/birds/spotted-flycatcher/",
  },
  "European Goldfinch": {
    note: "The twitter of a passing charm of Goldfinches can give away the flock overhead. Some British Goldfinches fly as far as Spain for winter.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/goldfinch",
  },
  Dunnock: {
    note: "From March to May, the Dunnock adds a fast, squeaky warble to the dawn chorus. The song often comes from a bush or a high perch.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/dunnock",
  },
  "Eurasian Wren": {
    note: "The Wren fits a remarkable volume into a tiny frame. Its string of high whistles ends in a trill and is especially worth listening for from March to May.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/wren",
  },
  "Long-tailed Tit": {
    note: "In winter, Long-tailed Tits trade thin, high calls as their flock darts between trees. Family groups travel together in search of food.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/long-tailed-tit",
  },
  "Eurasian Blue Tit": {
    note: "In winter, Blue Tit families join other tits to look for food, calling to stay in touch. The short song may start with high notes and finish with a rattling trill.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/blue-tit",
  },
  "Great Tit": {
    note: "The Great Tit’s ringing ‘tea-cher’ is easiest to pick out in spring and summer. In winter, Great Tits travel with other species in roving feeding flocks.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/great-tit",
  },
  "Eurasian Magpie": {
    note: "The Magpie’s rattling chatter is audible year-round. Some pairs start building their nests in midwinter, well ahead of the usual March to June nesting season.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/magpie",
  },
  "Common Wood-Pigeon": {
    note: "The Woodpigeon’s low coo carries through woodland, and its wings clatter on takeoff. Birds from continental Europe join British residents in winter.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/woodpigeon",
  },
  "Eurasian Blackcap": {
    note: "A Blackcap’s song builds from quiet warbling to a bold fluting finish. Many Blackcaps wintering in Britain come from central Europe, while British breeders tend to head towards the Mediterranean.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/blackcap",
  },
  "Coal Tit": {
    note: "The Coal Tit’s fine bill helps it feed among conifer needles. It stashes food for later and joins travelling bands of other tits in winter.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/coal-tit",
  },
  Goldcrest: {
    note: "Goldcrests cross the North Sea in autumn, joining resident birds for winter. Listen for their very high call in the canopy or among a roaming flock of tits.",
    source: "RSPB",
    url: "https://www.rspb.org.uk/birds-and-wildlife/goldcrest",
  },
  "Song Thrush": {
    note: "A Song Thrush may start staking out its territory in December. Listen for a short phrase repeated several times before the bird switches to the next one.",
    source: "BTO",
    url: "https://www.bto.org/sites/default/files/bird-table-issue-101-summer-2020.pdf#page=5",
  },
  "Eurasian Bullfinch": {
    note: "The Bullfinch gives itself away with a soft, single whistle. In spring it visits fruit trees to nip off the swelling buds.",
    source: "BTO",
    url: "https://www.bto.org/learn/about-birds/birdfacts/bullfinch",
  },
}));

export function fieldGuide(name) {
  return notes.get(name) ?? null;
}
