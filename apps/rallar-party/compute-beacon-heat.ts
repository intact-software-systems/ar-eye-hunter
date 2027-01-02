import { fnv1a32 } from '@shared/encoding/fnv1a32.ts';
import { computeShuffledOrder } from '@shared/random/compute-shuffled-order.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import type { BeaconWord } from './beacon-course.ts';
import { beaconDescription, type BeaconCourse } from './public-description.ts';

type JapaneseEntry = readonly [display: string, reading: string, target: string, ...variants: string[]];

const english = [
    'bay sail sea sky sun ice fog fin net ray cod oar bow aft ebb tug kelp gull pier reef dock mast port wave calm salt rope wind knot crew',
    'boat cape rock tide hull rain ship foam sand dune lake pond star moon crab fish buoy seal surf flag yard helm deck blue deep east west bell hold cove',
    'whale river beach shore spray light coast swell cargo kayak fleet wheel storm cloud north south sound chain plank float coral diver cliff trout shoal drift ferry shark squid wreck',
    'anchor harbor island launch bridge sunset sailor beacon paddle rescue signal breeze column strait rudder oyster salmon tanker diving voyage dinghy lagoon marina afloat ripple seagull iceberg flipper yachts vessel',
    'captain weather compass channel current lookout horizon trailer morning shelter starfish lifeboat sunlight fishing crossing offshore lantern lowland landing seaward thunder estuary seaplane dolphin mackerel mooring sunrise rainbow octopus pelican',
    'lighthouse navigation breakwater headland coastline windward longitude latitude sandbank waterfall rainstorm watchtower foghorn shoreline binoculars starboard underwater shipwreck driftwood lifeguard sailboat mainland northwest lightning snowstorm southeast speedboat peninsula reservoir submarine'
];

const norwegian = [
    'båt sjø hav vik fyr øy sol sky is ro tau lo le bro flo elv nes åre rev kai vind lys ly måke fisk mast seil salt blå nær',
    'bukt skip sand skjær regn bølge måne holme tang dyp sund fjell knute vest øst sør nord land lykt havn torsk sild strand laks skum tare åler baug dekk kurs',
    'anker fjord strøm krabbe kyst havet storm skjell øyer bris tåke robåt brygge lysglimt bekk bøyer stein skute flåte ferge åpen garn hytte grunt rolig sjøen båtlag sjømat makrell sjømil',
    'båtmann kaihus måneskinn sjøbris seiler fyrlys ankeret fugler teiner skjærgård kystby fartøy seilbåt tåkelur redning signal matros sjømerke seilas sjøfolk dykker rorbu vannet regnbue sandvik utsikt mørket lanterne sollys motor',
    'kompass kaptein sjømann skipsleia skipsvrak sjøstjerne horisont bølgeslag solskinn redningsvest fyrvokter vindkast havstrøm fergekai styrbord havbris nordlys sjøkart sandbanke regnbyge havbunn motvind medvind regntøy sjøfugl utkikk vestavind navigere seilskute sjøørret',
    'fyrtårnet kystlinje skipsfart vindretning sjøfarende fiskebåt bølgebryter vindstyrke værmelding redningsbåt nordavind havområdet saltvann seilføring lastebåt sjøsprøyt midnattssol ankerplass havnebyen dypvannskai tordenvær solnedgang seilregatta havforskning havstrømmer kystvakten passasjer kystsamfunn fiskestang navigasjon'
];

const japanese: readonly (readonly JapaneseEntry[])[] = [
    [
        ['島', 'しま', 'shima', 'sima'],
        ['海', 'うみ', 'umi'],
        ['波', 'なみ', 'nami'],
        ['空', 'そら', 'sora'],
        ['船', 'ふね', 'fune', 'hune'],
        ['風', 'かぜ', 'kaze'],
        ['雨', 'あめ', 'ame'],
        ['雪', 'ゆき', 'yuki'],
        ['霧', 'きり', 'kiri'],
        ['雲', 'くも', 'kumo'],
        ['朝', 'あさ', 'asa'],
        ['夜', 'よる', 'yoru'],
        ['網', 'あみ', 'ami'],
        ['星', 'ほし', 'hoshi', 'hosi'],
        ['塩', 'しお', 'shio', 'sio'],
        ['砂', 'すな', 'suna'],
        ['岩', 'いわ', 'iwa'],
        ['川', 'かわ', 'kawa'],
        ['沖', 'おき', 'oki'],
        ['浜', 'はま', 'hama'],
        ['陸', 'りく', 'riku'],
        ['貝', 'かい', 'kai'],
        ['蟹', 'かに', 'kani'],
        ['鯛', 'たい', 'tai'],
        ['虹', 'にじ', 'niji', 'nizi'],
        ['水', 'みず', 'mizu'],
        ['帆', 'ほ', 'ho'],
        ['舵', 'かじ', 'kaji', 'kazi'],
        ['泡', 'あわ', 'awa'],
        ['磯', 'いそ', 'iso']
    ],
    [
        ['港', 'みなと', 'minato'],
        ['岬', 'みさき', 'misaki'],
        ['錨', 'いかり', 'ikari'],
        ['小舟', 'こぶね', 'kobune'],
        ['鯨', 'くじら', 'kujira', 'kuzira'],
        ['鴎', 'かもめ', 'kamome'],
        ['魚', 'さかな', 'sakana'],
        ['イルカ', 'いるか', 'iruka'],
        ['光', 'ひかり', 'hikari'],
        ['小雨', 'こさめ', 'kosame'],
        ['浮き輪', 'うきわ', 'ukiwa'],
        ['氷', 'こおり', 'koori'],
        ['日差し', 'ひざし', 'hizashi', 'hizasi'],
        ['ボート', 'ぼーと', 'bo-to'],
        ['ヨット', 'よっと', 'yotto'],
        ['ロープ', 'ろーぷ', 'ro-pu'],
        ['カヌー', 'かぬー', 'kanu-'],
        ['桜', 'さくら', 'sakura'],
        ['緑', 'みどり', 'midori'],
        ['真珠', 'しんじゅ', 'shinju', 'sinju', 'sinzyu'],
        ['嵐', 'あらし', 'arashi', 'arasi'],
        ['帆柱', 'ほばしら', 'hobashira', 'hobasira'],
        ['飛沫', 'しぶき', 'shibuki', 'sibuki'],
        ['小島', 'こじま', 'kojima', 'kozima'],
        ['水面', 'みなも', 'minamo'],
        ['岩場', 'いわば', 'iwaba'],
        ['港町', 'みなとまち', 'minatomachi', 'minatomati'],
        ['大波', 'おおなみ', 'oonami'],
        ['小波', 'こなみ', 'konami'],
        ['釣り', 'つり', 'tsuri', 'turi']
    ],
    [
        ['海風', 'うみかぜ', 'umikaze'],
        ['船旅', 'ふなたび', 'funatabi', 'hunatabi'],
        ['岸辺', 'きしべ', 'kishibe', 'kisibe'],
        ['夕日', 'ゆうひ', 'yuuhi'],
        ['砂浜', 'すなはま', 'sunahama'],
        ['青空', 'あおぞら', 'aozora'],
        ['星空', 'ほしぞら', 'hoshizora', 'hosizora'],
        ['海辺', 'うみべ', 'umibe'],
        ['灯台', 'とうだい', 'toudai'],
        ['波音', 'なみおと', 'namioto'],
        ['夕焼け', 'ゆうやけ', 'yuuyake'],
        ['朝焼け', 'あさやけ', 'asayake'],
        ['早朝', 'そうちょう', 'souchou', 'soutyou'],
        ['水鳥', 'みずとり', 'mizutori'],
        ['潮風', 'しおかぜ', 'shiokaze', 'siokaze'],
        ['漁師', 'りょうし', 'ryoushi', 'ryousi'],
        ['海図', 'かいず', 'kaizu'],
        ['汽笛', 'きてき', 'kiteki'],
        ['汽船', 'きせん', 'kisen'],
        ['船長', 'せんちょう', 'senchou', 'sentyou'],
        ['海藻', 'かいそう', 'kaisou'],
        ['満潮', 'まんちょう', 'manchou', 'mantyou'],
        ['海水', 'かいすい', 'kaisui'],
        ['木陰', 'こかげ', 'kokage'],
        ['海亀', 'うみがめ', 'umigame'],
        ['帆船', 'はんせん', 'hansen'],
        ['海岸', 'かいがん', 'kaigan'],
        ['船員', 'せんいん', 'sennin', 'sen\'in'],
        ['船出', 'ふなで', 'funade', 'hunade'],
        ['見張り', 'みはり', 'mihari']
    ],
    [
        ['北風', 'きたかぜ', 'kitakaze'],
        ['南風', 'みなみかぜ', 'minamikaze'],
        ['西風', 'にしかぜ', 'nishikaze', 'nisikaze'],
        ['東風', 'ひがしかぜ', 'higashikaze', 'higasikaze'],
        ['風向き', 'かざむき', 'kazamuki'],
        ['追い風', 'おいかぜ', 'oikaze'],
        ['海原', 'うなばら', 'unabara'],
        ['大空', 'おおぞら', 'oozora'],
        ['救助', 'きゅうじょ', 'kyuujo', 'kyuuzyo'],
        ['潮騒', 'しおさい', 'shiosai', 'siosai'],
        ['日曜日', 'にちようび', 'nichiyoubi', 'nitiyoubi'],
        ['海底', 'かいてい', 'kaitei'],
        ['航海', 'こうかい', 'koukai'],
        ['漁船', 'ぎょせん', 'gyosen'],
        ['出港', 'しゅっこう', 'shukkou', 'syukkou'],
        ['入港', 'にゅうこう', 'nyuukou'],
        ['大型船', 'おおがたせん', 'oogatasen'],
        ['船着き場', 'ふなつきば', 'funatsukiba', 'hunatukiba'],
        ['桟橋', 'さんばし', 'sanbashi', 'sanbasi'],
        ['客船', 'きゃくせん', 'kyakusen'],
        ['海流', 'かいりゅう', 'kairyuu'],
        ['太陽', 'たいよう', 'taiyou'],
        ['向かい風', 'むかいかぜ', 'mukaikaze'],
        ['航路', 'こうろ', 'kouro'],
        ['波打ち際', 'なみうちぎわ', 'namiuchigiwa', 'namiutigiwa'],
        ['潮干狩り', 'しおひがり', 'shiohigari', 'siohigari'],
        ['防波堤', 'ぼうはてい', 'bouhatei'],
        ['夕暮れ', 'ゆうぐれ', 'yuugure'],
        ['海鳥', 'うみどり', 'umidori'],
        ['舵取り', 'かじとり', 'kajitori', 'kazitori']
    ],
    [
        ['水平線', 'すいへいせん', 'suiheisen'],
        ['地平線', 'ちへいせん', 'chiheisen', 'tiheisen'],
        ['渡り鳥', 'わたりどり', 'wataridori'],
        ['波しぶき', 'なみしぶき', 'namishibuki', 'namisibuki'],
        ['潮の流れ', 'しおのながれ', 'shiononagare', 'siononagare'],
        ['天気図', 'てんきず', 'tenkizu'],
        ['雲行き', 'くもゆき', 'kumoyuki'],
        ['船乗り', 'ふなのり', 'funanori', 'hunanori'],
        ['星明かり', 'ほしあかり', 'hoshiakari', 'hosiakari'],
        ['月明かり', 'つきあかり', 'tsukiakari', 'tukiakari'],
        ['風車', 'ふうしゃ', 'fuusha', 'huusya'],
        ['気圧計', 'きあつけい', 'kiatsukei', 'kiatukei'],
        ['雷雨', 'らいう', 'raiu'],
        ['海峡', 'かいきょう', 'kaikyou'],
        ['水深', 'すいしん', 'suishin', 'suisin'],
        ['深海', 'しんかい', 'shinkai', 'sinkai'],
        ['高波', 'たかなみ', 'takanami'],
        ['水族館', 'すいぞくかん', 'suizokukan'],
        ['白い帆', 'しろいほ', 'shiroiho', 'siroiho'],
        ['太平洋', 'たいへいよう', 'taiheiyou'],
        ['大西洋', 'たいせいよう', 'taiseiyou'],
        ['日本海', 'にほんかい', 'nihonkai'],
        ['サンゴ礁', 'さんごしょう', 'sangoshou', 'sangosyou'],
        ['貨物船', 'かもつせん', 'kamotsusen', 'kamotusen'],
        ['通り雨', 'とおりあめ', 'tooriame'],
        ['灯台守', 'とうだいもり', 'toudaimori'],
        ['望遠鏡', 'ぼうえんきょう', 'bouenkyou'],
        ['遊覧船', 'ゆうらんせん', 'yuuransen'],
        ['船大工', 'ふなだいく', 'funadaiku', 'hunadaiku'],
        ['方角', 'ほうがく', 'hougaku']
    ],
    [
        ['海岸線', 'かいがんせん', 'kaigansen'],
        ['海水浴場', 'かいすいよくじょう', 'kaisuiyokujou', 'kaisuiyokuzyou'],
        ['航海日誌', 'こうかいにっし', 'koukainisshi', 'koukainissi'],
        ['避難場所', 'ひなんばしょ', 'hinanbasho', 'hinanbasyo'],
        ['救命ボート', 'きゅうめいぼーと', 'kyuumeibo-to'],
        ['航海士', 'こうかいし', 'koukaishi', 'koukaisi'],
        ['天気予報', 'てんきよほう', 'tenkiyohou'],
        ['海上保安庁', 'かいじょうほあんちょう', 'kaijouhoanchou', 'kaizyouhoantyou'],
        ['観測地点', 'かんそくちてん', 'kansokuchiten', 'kansokutiten'],
        ['気象情報', 'きしょうじょうほう', 'kishoujouhou', 'kisyouzyouhou'],
        ['熱帯低気圧', 'ねったいていきあつ', 'nettaiteikiatsu', 'nettaiteikiatu'],
        ['航海計画', 'こうかいけいかく', 'koukaikeikaku'],
        ['航路標識', 'こうろひょうしき', 'kourohyoushiki', 'kourohyousiki'],
        ['北極星', 'ほっきょくせい', 'hokkyokusei'],
        ['衛星写真', 'えいせいしゃしん', 'eiseishashin', 'eiseisyasin'],
        ['高気圧', 'こうきあつ', 'koukiatsu', 'koukiatu'],
        ['沿岸警備', 'えんがんけいび', 'engankeibi'],
        ['海底火山', 'かいていかざん', 'kaiteikazan'],
        ['風向計', 'ふうこうけい', 'fuukoukei', 'huukoukei'],
        ['風速計', 'ふうそくけい', 'fuusokukei', 'huusokukei'],
        ['気象衛星', 'きしょうえいせい', 'kishoueisei', 'kisyoueisei'],
        ['波浪注意報', 'はろうちゅういほう', 'harouchuuihou', 'haroutyuuihou'],
        ['渡し船', 'わたしぶね', 'watashibune', 'watasibune'],
        ['海底探査', 'かいていたんさ', 'kaiteitansa'],
        ['漁業無線', 'ぎょぎょうむせん', 'gyogyoumusen'],
        ['大型客船', 'おおがたきゃくせん', 'oogatakyakusen'],
        ['日の出の時刻', 'ひのでのじこく', 'hinodenojikoku', 'hinodenozikoku'],
        ['救命道具', 'きゅうめいどうぐ', 'kyuumeidougu'],
        ['大陸棚', 'たいりくだな', 'tairikudana'],
        ['地中海', 'ちちゅうかい', 'chichuukai', 'tityuukai']
    ]
];

const graphemes = new Intl.Segmenter('ja', { granularity: 'grapheme' });
const beaconPack: Readonly<Record<BeaconCourse, readonly (readonly BeaconWord[])[]>> = {
    en: english.map(toLatinWords),
    nb: norwegian.map(toLatinWords),
    'ja-romaji': japanese.map((entries) =>
        entries.map(([display, reading, target, ...variants]) => toBeaconWord(display, reading, [target, ...variants]))
    ),
    'ja-kana': japanese.map((entries) => entries.map(([display, reading]) => toBeaconWord(display, reading, [reading])))
};

export function computeBeaconHeat(course: BeaconCourse, seed: string, heat: number): readonly BeaconWord[] {
    const bands = beaconPack[course];
    if (!Number.isInteger(heat) || heat < 1 || heat >= bands.length) {
        throw new RangeError('Beacon heat outside the pack');
    }
    const random = createSeededRandom(fnv1a32(JSON.stringify([beaconDescription.packVersion, course, seed, heat])));
    return computeShuffledOrder([...bands[heat - 1], ...bands[heat]], random);
}

function toLatinWords(band: string): readonly BeaconWord[] {
    return band.split(' ').map((target) => toBeaconWord(target, target, [target]));
}

function toBeaconWord(display: string, reading: string, accepted: readonly string[]): BeaconWord {
    const target = accepted[0];
    const points = Array.from(graphemes.segment(target)).length;
    return { display, reading, target, accepted, points };
}
