# Twenty drawings in Play

[Challenge](README.md) · [390 × 844](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/390.jpg) · [320 × 568](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/320.jpg)

Read across each row from paper to untouched model, chosen edit, edited right
side, first and second roles, then offline return to the first role's world.
Rows follow the table. Used production build e8934318a9 with Chromium touch
emulation and Metal, default settings, independent local profiles. Replayed
team-made points with a pointer via [Draw mine](../../../../tests/playwright/fjordfall/drawings/draw-recipe.ts). Sources
are [original](../../../../tests/playwright/fjordfall/drawings/art.ts), [Wonder](../../../../tests/playwright/fjordfall/drawings/sketches.ts),
[Challenge](../../../../tests/playwright/fjordfall/drawings/subjects.ts), [Playing](../../../../tests/playwright/fjordfall/drawings/playing-drawings.ts) and
[eight additions](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/additions.ts). Kept each set's intended marks from the plan.

Each role took six choices after drawing. Make 3D, dismiss any automatic
preview if needed, Try shapes, choose the treatment below, Use shape, Bring
to life and select the role. No expert tools or intervention. Timings in
milliseconds are drawing / last stroke to active ride or Dive control, for
role one then role two. This includes automated taps, waits and on role one
three screenshot pauses. Four to five concurrent browsers shared the host.
Then hold W for 350 ms, Edit world, wait for Saved and service worker,
go offline, reload, Enter world and check Camera. All 80 reached those
controls. Missing toys in frame remain a failure to find them. A second
pass of 40 runs captured the settled default and Camera → Right separately.
No evidence here of unaided discovery, voluntary play or a physical phone.

| Drawing   | Edit      | Roles         | 390                  | 320                  | Reviewer impression                                         |
| --------- | --------- | ------------- | -------------------- | -------------------- | ----------------------------------------------------------- |
| elephant  | Round     | Walk / Fly    | 1751/1405, 1650/1652 | 2158/1420, 1901/1113 | Trunk clears body, loses separation end-on.                 |
| dragon    | Round     | Fly / Swim    | 1031/1493, 1074/1316 | 1189/1157, 1264/1483 | Angular wing holds in profile. Empty bridge on return.      |
| octopus   | Fan out   | Swim / Walk   | 1388/1656, 1568/1078 | 3374/1879, 3098/1245 | Fan out gives distinct side legs. Face still vanishes.      |
| bird      | Round     | Fly / Crawl   | 1352/1390, 1719/1213 | 2165/1508, 3609/1342 | Wing line holds. No visible bird on landing after reload.   |
| crab      | Round     | Crawl / Fly   | 2170/1218, 1948/1102 | 3719/1500, 3751/1627 | Raised pincers clear, converge end-on.                      |
| jellyfish | Round     | Swim / Fly    | 1948/1342, 1626/1250 | 2769/1526, 3270/1428 | Dangling threads survive, read as one stick end-on.         |
| imaginary | Round     | Walk / Drive  | 1024/1451, 1059/1304 | 1716/1601, 2313/1334 | Off-centre eye and loose dot survive, side reads as a drop. |
| pet       | Round     | Walk / Fly    | 927/1366, 725/1080   | 2334/1836, 2284/1570 | Six legs visible, lime blends with path and grass.          |
| scribble  | Round     | Fly / Crawl   | 320/1065, 417/1003   | 1192/1515, 735/1243  | Open crossings hold until turned. Nearly invisible in Play. |
| snail     | Round     | Crawl / Drive | 1671/1087, 1596/978  | 2543/1702, 2808/1450 | Orange spiral carries identity, even from afar.             |
| bicycle   | Round     | Drive / Walk  | 978/1229, 1230/1031  | 1935/1729, 2321/1263 | Frame clear, round edit dims rims. Prefer default.          |
| sports    | Round     | Drive / Fly   | 1746/1030, 1786/1034 | 3395/1353, 3030/1353 | Separated tyres visible in profile, end view balloons.      |
| sailboat  | Round     | Swim / Drive  | 1945/1602, 1879/1399 | 3828/1475, 4426/1212 | Flag survives. Sail below surface reads as a wreck.         |
| chair     | Deep band | Walk / Swim   | 787/1275, 889/940    | 1692/1389, 1411/1143 | Seat gap holds, rear edge melts into path.                  |
| teapot    | Round     | Walk / Fly    | 1853/1268, 1853/1096 | 2943/1613, 2863/1326 | Open handle clear, profile much stronger than end view.     |
| bridge    | Round     | Swim / Fly    | 602/1091, 635/937    | 2003/1566, 1992/1187 | Fin visible, deck hard to judge underwater.                 |
| tower     | Round     | Walk / Drive  | 579/1072, 573/893    | 1444/1493, 1408/1446 | Crown notch holds, rider overlaps top.                      |
| gate      | Round     | Drive / Crawl | 709/1003, 566/870    | 1492/1790, 1345/2209 | Brace and hinge paint hold. Narrow as a line from side.     |
| cabin     | Round     | Walk / Fly    | 678/1180, 694/984    | 3138/2547, 2198/2193 | Doorway stays open, no obvious interior depth.              |
| sign      | Round     | Fly / Walk    | 987/1225, 874/1193   | 1384/2606, 1464/1284 | Point clear until turned. Arrow absent on return.           |

Both independent reviewers of the play frames liked the elephant and
teapot and flagged the pale pet and scribble. One singled out the bicycle's
geometry, though I prefer the original rims. One wanted to touch the
silhouette in Play. The other noted that a rider and bubbles suggest a role
but stills cannot prove control. Neither saw proof of a working gate or
crossing. The immediate fix to test is Shape from a stationary toy's own
menu. Next, frame airborne toys on return and check ground contrast before
adding more surface detail.

## Replays at phases 4 and 10

[Compare the three passes](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/replay.jpg). Each pair is the first role in
Play and its offline return. Read baseline, phase 4 and phase 10 at 390
on the left, then repeat at 320 on the right. Same subjects, strokes,
roles, choices, controls and camera checks. The local production snapshots
were based on 02deb8e39f and b4f39e90a4 respectively, including concurrent
work in the checkout. These were intermediate builds. Each completed all
80 play and reload checks and 40 angle checks. Timings in the same units
as above include five or six concurrent workers and capture overhead.
These comparisons cannot establish physical device performance.

| Drawing   | 390 phase 4          | 390 phase 10         | 320 phase 4          | 320 phase 10         |
| --------- | -------------------- | -------------------- | -------------------- | -------------------- |
| elephant  | 3363/2282, 3918/1795 | 1924/1393, 2568/1068 | 2987/1392, 3455/1563 | 4565/2078, 4474/1726 |
| dragon    | 1716/1115, 2469/2001 | 1115/1291, 1160/1288 | 2097/1824, 2812/1775 | 2559/2002, 2541/1737 |
| octopus   | 3782/2489, 2931/1350 | 2163/1632, 2415/1420 | 3975/2184, 2472/1567 | 4751/2012, 4279/1728 |
| bird      | 3030/1662, 2401/1204 | 3568/2104, 3689/1747 | 2583/1505, 1930/1160 | 3928/1499, 3599/1298 |
| crab      | 3664/1397, 4554/1312 | 5005/2118, 4951/1936 | 3558/1436, 4273/1200 | 4557/2127, 4578/2069 |
| jellyfish | 2553/1604, 2967/2007 | 3898/1464, 3209/1575 | 3145/1233, 2983/1421 | 2861/1477, 2717/1330 |
| imaginary | 2128/1826, 1614/1357 | 2480/2197, 2864/1676 | 1447/1428, 2760/2440 | 1362/1204, 1489/1243 |
| pet       | 2482/3050, 2283/1574 | 1956/2175, 2418/1714 | 2199/1933, 2657/1337 | 1078/1240, 2925/1433 |
| scribble  | 859/1909, 382/1204   | 450/2115, 739/1390   | 577/1540, 788/1348   | 887/1546, 562/1216   |
| snail     | 2982/1917, 3171/1717 | 3016/1895, 2892/1481 | 3106/1743, 3220/1278 | 2988/1483, 3125/1694 |
| bicycle   | 1813/1598, 1943/1287 | 2284/1678, 2917/1528 | 1835/1573, 1758/1151 | 1419/1707, 1774/1335 |
| sports    | 4018/1932, 4416/1650 | 4826/1397, 4702/1348 | 6579/2115, 6594/2071 | 2619/1438, 2897/1445 |
| sailboat  | 5447/1913, 5705/1608 | 3659/1991, 5125/1390 | 4828/1469, 2625/1068 | 4700/1864, 4566/1394 |
| chair     | 2788/1580, 2151/1494 | 1544/1580, 1736/1375 | 1494/2263, 1356/1625 | 1442/1525, 1618/1766 |
| teapot    | 4503/2273, 2904/1540 | 4978/2204, 5401/2056 | 6802/2335, 3498/1355 | 3174/1797, 3984/1944 |
| bridge    | 1861/1674, 1512/1030 | 1698/1627, 1239/1412 | 1321/1337, 1401/1256 | 1768/1762, 1433/1529 |
| tower     | 1186/1585, 1066/1333 | 1317/1313, 1132/982  | 1128/1772, 948/1107  | 1117/1237, 915/895   |
| gate      | 1584/1779, 1250/1000 | 1428/1771, 1146/1638 | 1346/1233, 969/1025  | 1173/1653, 1298/1459 |
| cabin     | 2137/2315, 2453/1967 | 1371/1918, 1081/1936 | 1031/1370, 1108/1153 | 1235/2064, 1924/1459 |
| sign      | 2002/1404, 1264/1846 | 1469/2160, 2049/1252 | 1149/1520, 755/997   | 1224/1526, 1375/1559 |

## The crooked ear in Little Fjord Village

[390 above, 320 below](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/ear.jpg). From Quick build → Draw a creation, make
the same purple imaginary creature. In Shape by touch, Bend its left
ear two steps across and three up. Both first placements overlapped
an object and disabled Place. Land found a nearby valid spot on both
screens. The first placement from a village walk now uses that same
search if the proposed spot is invalid. The next three frames show the
corrected preview, Resume play and offline return. The body is very
close, but the eye, asymmetry and village remain identifiable.

A new square replay failed at disabled Place. It now succeeds, then
manually entering the conflicting position still blocks placement until
Land is chosen. Five Quick build tests and both ear reruns passed.

## Recovering a flyer

The dragon, bird, scribble and sign still left the opening frame at
both widths. The original drawings were present. After an offline return,
Map → Landmark → Creation 1 → Guide me put the target about three metres
ahead but omitted its height. Free flight and ascending alone could put
the camera underneath the creation. Looking straight up often showed only
a fragment. Ascend to around four or five metres, move backwards for about
a second and tilt up a little. That brought all four back into view at
both widths. [Eight recoveries](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/air.jpg) in the order listed, 390 on
the left and 320 on the right, showing guidance, ascent, retreat and tilt.

The [eight matched repeats](https://github.com/intact-software-systems/ar-eye-hunter/blob/69e66fb09e694fd20473caad8321aa86f57d0721/apps/fjordfall/audit/playground/guide.jpg) now show how far to climb.
Guide me adds an up or down arrow and metres for drawings at least two
metres above or below you. Standing directly underneath no longer says
Arrived. The return camera still starts on the ground and framing still
takes a manual retreat and tilt.

Before the change the offline test read only “Ahead · 3 m”. During review
the village bank camera also made the market seem three metres below the
walker. Guidance now uses the local player's position on foot, the tracked
pose when riding or swimming, and the lens in Free flight. Ground pins
keep their original directions. A separate position query preserves the
saved walking view after a regression surfaced in Rainbow Crossing.
All 248 focused tests and 12 touch map checks passed, including the
raised bank with a second player and clearing a 48-character waypoint
at 320 pixels wide. These are scripted checks. Unaided recovery on a
physical phone remains unverified.
