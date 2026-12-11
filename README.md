# SmartHomeD

Web nadzorna ploča za Arduino. Widgete možeš dodavati, premještati, mijenjati im veličinu i brisati. Sučelje radi u browseru na računalu i na mobitelu.

Dva načina rada:

```
A) UNO R4 WiFi (preporučeno)   pločica ──WiFi──► browser na mobitelu ili računalu
B) UNO R3 (ili R4 preko USB-a) pločica ──USB──► računalo (server.js) ──WiFi──► browser
```

---

## 1. Arduino UNO R4 WiFi: bez računala

Pločica sama poslužuje sučelje. Raspored widgeta sprema se u njezin EEPROM, pa ostaje i nakon gašenja i isti je na svim uređajima.

1. U Arduino IDE-u, u **Boards Manageru** instaliraj **Arduino UNO R4 Boards**.
2. U **Library Manageru** instaliraj **ArduinoGraphics**. Treba za ispis IP adrese na LED matrici. Ako je ne želiš, u kodu postavi `SHOW_IP_ON_MATRIX 0`.
3. Otvori `firmware/SmartHomeD_R4/SmartHomeD_R4.ino` i u kartici `arduino_secrets.h` upiši ime i lozinku WiFi mreže. Mreža mora biti na 2,4 GHz.
4. Odaberi **Board: Arduino UNO R4 WiFi** i klikni **Upload**.
5. Na LED matrici prvo se prikaže ikona WiFi-ja, zatim proleti IP adresa (npr. `192.168.1.50`) i na kraju ostane ikona kućice. IP je ispisan i u Serial Monitoru (115200).
6. Na mobitelu ili računalu u istoj mreži otvori `http://192.168.1.50`. Na mobitelu odaberi „Dodaj na početni zaslon” i sučelje će se otvarati kao aplikacija.

**Savjet:** u postavkama routera pločici dodijeli stalnu IP adresu (DHCP rezervacija), da se adresa ne mijenja.

**Ako se pločica ne uspije spojiti na WiFi**, sama pokrene pristupnu točku **SmartHomeD** (lozinka `smarthome123`, može se promijeniti u `arduino_secrets.h`). Spoji mobitel na nju i otvori `http://192.168.4.1`.

**Izmjena sučelja:** izvorni kod sučelja nalazi se u mapi `src/` (`app.js`, `sim.js`), a stilovi u `public/style.css`. Naredba `npm run build` prevodi `src/` u `public/` tako da radi i u starijim preglednicima. Naredba `npm run build:r4` radi isto i dodatno ugrađuje sučelje u firmware kao `web_assets.h`. Za obje treba Node.js i jednom pokrenut `npm install`. Nakon `build:r4` ponovno prenesi firmware na pločicu.

### Igre na GitHubu (UNO R4)

Igre su prevelike za memoriju pločice, pa se ne nalaze u `web_assets.h`. Sučelje ih učitava tek kad otvoriš izbornik igara, ovim redom:
1. `games.js` uz stranicu – tako radi računalni poslužitelj (`server.js`), bez interneta;
2. javni GitHub repozitorij `MladenGunjevic/smarthomed-igre` preko jsDelivr CDN-a;
3. GitHub Pages istog repozitorija (rezerva).

Uređaj na kojem igraš (TV, mobitel) zato treba internet. Kad promijeniš igre: `npm run build`, pa novi `public/games.js` učitaj u repozitorij (Add file → Upload files). jsDelivr može do 12 h čuvati staru verziju; odmah je osvježiš otvaranjem https://purge.jsdelivr.net/gh/MladenGunjevic/smarthomed-igre@main/games.js. Drugi repozitorij postaviš u `GAMES_REPO` na vrhu dijela za igre u `src/app.js`.

### Više WiFi mreža

Pločica pamti više mreža i sama se spaja na najjaču koja je u dometu. Mreže možeš dodati na dva načina:

- **U sučelju**: Postavke → WiFi mreže. Tipka „Pretraži mreže u dometu“ pokaže okolne mreže; klikneš jednu, upišeš lozinku i spremiš. Stane do 5 mreža, a čuvaju se na pločici i nakon gašenja. Tu je i „Spoji se“ za ručno prebacivanje i brisanje mreže. Lozinke se nikad ne šalju natrag u preglednik.
- **U kodu**: u `arduino_secrets.h` uz `SECRET_SSID` / `SECRET_PASS` po želji dodaj `SECRET_SSID2` / `SECRET_PASS2` … do `SECRET_SSID5`.

Ako nijedna poznata mreža nije u dometu, pločica pokrene pristupnu točku „SmartHomeD“ (lozinka iz `AP_PASS`, adresa http://192.168.4.1). Tada se spoji mobitelom na „SmartHomeD“, otvori Postavke → WiFi mreže i dodaj mrežu: pločica se odmah prebaci na nju i ispiše novu adresu na LED matrici. U načinu pristupne točke pločica svake 3 minute provjeri je li se pojavila poznata mreža (npr. kad se ruter upali nakon nestanka struje), ali ne dok netko koristi sučelje.

Podržane su samo mreže na 2,4 GHz.

## 2. Arduino UNO R3: preko računala

1. U Arduino IDE-u otvori `firmware/SmartHomeD/SmartHomeD.ino` i prenesi ga na pločicu (Upload).
2. Treba ti [Node.js](https://nodejs.org) 18 ili noviji. Zatim u mapi projekta:

```bash
npm install
npm start
```

Poslužitelj sam pronalazi Arduino i ispisuje adrese za računalo i za mobitel. Ovako radi i R4 WiFi spojen USB kabelom, jer oba firmwarea koriste isti protokol.

| Naredba | Što radi |
|---|---|
| `npm run demo` | radi bez Arduina, sa simuliranim podacima |
| `node server.js --serial COM3` | ručno zadaje port (Linux: `/dev/ttyACM0`) |
| `node server.js --port 3000` | drugi HTTP port |

> Ako je u Arduino IDE-u otvoren Serial Monitor, poslužitelj se ne može spojiti na port, pa ga zatvori.

Bez poslužitelja: u Chromeu ili Edgeu otvori `public/index.html` i odaberi **Izravno preko USB-a**. Ovaj način radi samo na računalu.

---

## 3. Widgeti

| Widget | Za što | Pinovi |
|---|---|---|
| **Prekidač** | svjetlo, relej, utičnica | bilo koji D2–D13 |
| **Dimer (PWM)** | jačina LED-a, brzina ventilatora (preko MOSFET-a) | D3, D5, D6, D9, D10, D11 |
| **Servo motor** | rolete, brava, ventil, s dva gumba za brze položaje | D2–D13 (R3: najviše 4, R4: najviše 6) |
| **Tipkalo (impuls)** | garaža, kapija: relej uključen na zadani broj ms | D2–D13 |
| **RGB LED** | boja LED trake/diode | 3 PWM pina |
| **Analogni senzor** | LDR, LM35, TMP36, vlaga tla, potenciometar, s grafom i upozorenjem | A0–A5 |
| **Digitalni senzor** | vrata/prozor (reed), PIR, senzor vode, s obavijesti pri promjeni | D2–D13 |
| **Temperatura i vlaga** | DHT11 / DHT22 | D2–D13 (jedan senzor) |
| **Vrijeme vani** | trenutna temperatura, opis vremena, osjećaj, vlaga, vjetar; u velikoj veličini i prognoza za 5 dana | ne koristi pinove |
| **Radio** | internetski radio: stanice iz Hrvatske, regije i svijeta, s tipkama sviraj/pauza, prethodna/sljedeća i glasnoćom; u velikoj veličini i popis stanica | ne koristi pinove |
| **TV i video uživo** | TV programi uživo, YouTube, web i IP kamere ili vlastiti link; tipke gledaj/zaustavi, prethodni/sljedeći kanal, zvuk i cijeli zaslon; popis kanala uz video | ne koristi pinove |
| **Izlazak i zalazak sunca** | vremena izlaska i zalaska, luk s trenutnim položajem sunca, vrijeme do sljedećeg događaja; u velikoj veličini i duljina dana te razlika u odnosu na jučer | ne koristi pinove |

**Radio** svira na uređaju na kojem je sučelje otvoreno (mobitel, računalo, TV), a ne na Arduinu. Stanice dolaze iz besplatnog imenika [radio-browser.info](https://www.radio-browser.info). U postavkama widgeta biraš zemlju i žanr, tražiš stanicu po imenu, preslušavaš je tipkom ▶ i dodaješ do 20 omiljenih. Dok ne dodaš nijednu, widget prikazuje najpopularnije stanice iz odabrane zemlje. Glasnoća i zadnja stanica pamte se posebno na svakom uređaju. Neke stanice emitiraju u formatima koje stariji preglednici, npr. na TV-u, ne podržavaju. Tada widget javi da stanica ne radi, pa odaberi drugu.

**TV i video uživo** prikazuje video na uređaju na kojem je sučelje otvoreno, a ne prolazi kroz Arduino. U postavkama widgeta:

- **TV programi uživo**: biraš zemlju, filtriraš po vrsti (vijesti, glazba, djeca, sport…) i tražiš po imenu. Popis dolazi iz javnog imenika [iptv-org](https://github.com/iptv-org/iptv). Widget skriva geo-blokirane kanale, kanale koji traže posebna zaglavlja, DASH (.mpd) i neslužbena preusmjeravanja.
- **Vlastiti link**: YouTube video ili prijenos uživo (watch, youtu.be ili /live/ link), YouTube kanal (UC… ID), HLS (.m3u8), MP4, MJPEG ili snimka (.jpg) IP kamere, ili stranica za ugradnju. Widget sam prepozna vrstu linka. RTSP preglednici ne podržavaju, pa u kameri potraži HLS ili MJPEG adresu.

U widget stane do 10 kanala. Opcija „Pokreni sam od sebe“ uključuje prvi kanal bez zvuka čim se stranica otvori, što je zgodno za TV ili tablet na zidu. Dvoklik ili gumb ⤢ otvara cijeli zaslon. Na starijim TV preglednicima bez te mogućnosti video se raširi preko cijele stranice, a izlaz je tipka Back ili Esc.

Neki kanali ipak neće raditi, jer ih postaja dopušta gledati samo na svojoj stranici ili u svojoj državi. Tada widget javi da kanal ne radi. Za HLS se pri prvom pokretanju s interneta učita mali modul hls.js (jsDelivr), pa uređaj treba internet.

Widgeti **Vrijeme vani** i **Izlazak i zalazak sunca** koriste besplatne podatke s [Open-Meteo.com](https://open-meteo.com) i ne trebaju API ključ. Lokaciju biraš pretragom po imenu mjesta ili ručnim unosom koordinata. Podatke dohvaća preglednik na mobitelu ili računalu, a ne Arduino, pa taj uređaj treba pristup internetu. Podaci se osvježavaju svakih 10 minuta, a položaj sunca svake minute. Gumb „Moja lokacija” vidljiv je samo kad je stranica otvorena preko `https://` ili `localhost`, jer preglednici na običnoj `http://` adresi ne daju lokaciju. Na R4 zato koristi pretragu po imenu.

**Uređivanje:** klikni **Uredi**. Na mobitelu widget premještaš povlačenjem ručice ⋮⋮, a na računalu povlačenjem cijelog widgeta. Gumb ↗ mijenja veličinu (mala → široka → velika). Obrisani widget možeš vratiti gumbom „Poništi”.

U **Postavkama** biraš način spajanja, mijenjaš naziv ploče te izvoziš ili uvoziš raspored.

**Teme:** gumb s paletom u gornjoj traci nudi 10 tema: Grafit, Svjetlo, Ocean, Šuma, Zalazak, Lavanda, Pijesak, Nord, Menta i Neon. Ima i opciju „Automatski”, koja prati svijetli ili tamni način uređaja. Svaka tema ima vlastite boje, font i oblik kartica. Fontovi (Inter, Plus Jakarta Sans, Manrope, Sora, Nunito, DM Sans s Frauncesom, IBM Plex Sans, Poppins, Space Grotesk) učitavaju se s Google Fonts. Bez interneta, npr. u načinu pristupne točke, sučelje koristi sistemski font, a boje teme ostaju iste. Tema se pamti posebno za svaki uređaj.

---

### Pametni TV i stariji preglednici

Sučelje se prevodi u stariji JavaScript (ES5) i dobiva zamjene za novije funkcije preglednika. Zato radi i u ugrađenim preglednicima pametnih televizora, npr. Philips sa sustavom Saphi, i na starijim mobitelima. Preglednik mora podržavati barem CSS varijable, što znači otprilike Chrome 49 ili noviji. Ako se sučelje ipak ne pokrene, na dnu ekrana prikaže se crveni okvir s razlogom i podacima o pregledniku. Fotografiraj ga i pošalji.

## Igre

Gumb s joystickom u gornjoj traci otvara stranicu **Igre**, a izravna adresa je `http://<adresa>/#igre`. Ima pet arkadnih i dvije društvene igre. Arkadne igre su vlastite verzije s vlastitom grafikom:

| Igra | Opis | Upravljanje |
|---|---|---|
| **Zmija** | jedi plodove i rasti | smjer |
| **Ping** | stolni tenis protiv računala, prvi do 7 | gore/dolje ili povlačenje prstom |
| **Cigle** | razbij sve cigle, svaka razina je brža | lijevo/desno, A lansira lopticu |
| **Svemirci** | obrani Zemlju od valova osvajača | lijevo/desno, A puca |
| **Blokovi** | slaži padajuće blokove u redove | lijevo/desno, gore ili A okreće, dolje ubrzava, B spušta |

### Društvene igre

| Igra | Opis |
|---|---|
| **Čovječe ne ljuti se** | klasična igra za 2–4 igrača. Šestica uvodi figuru i daje još jedno bacanje, tuđa figura se izbacuje u kućicu, a u cilj se ulazi točnim brojem. |
| **Kvart** | vlastita igra trgovanja nekretninama, smještena u Dubravu 2040., uređenu kao zagrebačka Florida. Ima 32 polja (Dubec Dunes, Retkovec Beach, Čulinec Marina, Grižanska Art Deco, Avenija Dubrava Ocean Drive…), dvije stanice (Dubrava Express i Vodeni taxi), kartice Šansa i Kvartovska blagajna te zatvor. Kad skupiš cijelu boju, možeš graditi do 3 vile i resort. |

- **Igrači:** prije igre biraš 2–4 igrača. Za svako mjesto biraš Čovjek, Računalo ili Nema, a ljudima upisuješ imena. Svi igraju na istom ekranu i izmjenjuju se, što je najbolje na TV-u.
- **Pravila Kvarta:** pojednostavljena, bez dražbi, hipoteka i trgovanja između igrača. Tko ne može platiti, automatski prodaje vile, pa nekretnine banci, a ako ni to nije dovoljno, bankrotira.
- **Trajanje Kvarta:** kratka (15 krugova), srednja (30 krugova) ili do bankrota. Kad istekne vrijeme, pobjeđuje igrač s najvećom imovinom.
- **Upravljanje:** strelice ili joystick biraju gumb u traci ispod ploče, a A/OK ga potvrđuje. Na mobitelu dodirneš gumb, a u Čovječe možeš dodirnuti i samu figuru.
- **Ljestvica:** za društvene igre broji pobjede ljudskih igrača u kvartalu.

### Šah, bela, jamb i potapanje brodova

| Igra | Igrači | Opis |
|---|---|---|
| **Šah** | 2 | Puna pravila: rokada, en passant, promocija, šah-mat, pat i remi (nedovoljno materijala, 50 poteza, trostruko ponavljanje). Računalo ima tri razine. Figure biraš strelicama i OK-om ili dodirom. Na mobitelu crni vidi ploču okrenutu prema sebi. |
| **Bela** | 4 (2 para) | 32 karte, nakon 6 karata zove se adut (djelitelj mora), pa stižu još 2 karte. Vrijedi obveza boje i ubera, a tko nema boju, mora sjeći adutom. Zvanja (20/50/100, četiri dečka 200, četiri devetke 150, četiri iste 100) i bela (+20) računaju se automatski. Tim koji je zvao pada ako nema više bodova od protivnika. Za sve štihove dobiva se +90. Igra se do 501 ili 1001. |
| **Jamb** | 1–4 | 5 kocaka i 3 bacanja. Kratki listić ima stupce Dolje i Slobodno, a puni još Gore i Najavu. Kenta vrijedi 66/56/46, triling 3×+10, ful zbroj+30, poker 4×+40, jamb 5×+50, a 60+ u gornjem dijelu daje +30. Ljestvica bilježi najviše bodove. |
| **Četiri u nizu** | 2 | Ploča 7 × 6: ubacuješ žeton u stupac, pobjeđuje tko prvi složi četiri u nizu (vodoravno, okomito ili ukoso). Računalo ima tri razine. |
| **Dama** | 2 | 8 × 8, obvezno uzimanje, višestruki skokovi, kamenčići uzimaju i unatrag, leteća dama. Remi nakon 30 poteza samo damama bez uzimanja. Računalo ima tri razine. |
| **Mlin** | 2 | Po 9 figura: postavljanje, pomicanje i skakanje s tri figure. Mlin uzima protivničku figuru (najprije one izvan mlina). |
| **Briškula** | 2, 3 ili 4 (parovi) | Trevizanske karte, 3 karte u ruci, zadnja karta špila je adut, boja se ne mora poštovati. As 11, trica 10, kralj 4, konj 3, fanat 2 – pobjeđuje više od 60 od 120. U troje bez duje špada. |
| **Trešeta** | 2, 3 ili 4 (parovi) | Bez aduta, obvezna boja, jačina 3-2-A-K-C-F-7…4. As 1 bod, ostale figure po 1/3, zadnji štih +1. Akuže (napolitana, tri/četiri asa, duje, trice) računaju se same. U dvoje se vuče iz špila. Do 21, 31 ili 41. |
| **Potapanje brodova** | 2 | Ploča 10×10, flota 4-3-3-2-2-2-1-1-1-1, brodovi se ne dodiruju i raspoređuju se nasumično (može se promiješati). Pogodak daje još jedan hitac. Računalo prvo traži, a nakon pogotka dovršava brod. |

**Skrivene karte i flote:** u beli i brodovima svatko na mobitelu vidi samo svoje karte, odnosno svoju flotu. Ako na istom TV-u igra više ljudi, TV prije svakog poteza traži „Prikaži karte”, da ostali mogu skrenuti pogled. Napomena: stanje igre putuje kućnom mrežom nezaštićeno, pa bi netko tko zna čitati promet mogao vidjeti tuđe karte.

### Igra s mobitelima: TV je ploča, mobiteli su kontroleri

1. Na TV-u otvori Čovječe ne ljuti se ili Kvart. U postavkama igrača jedno ili više mjesta postavi na **Mobitel**.
2. TV otvori sobu i pokaže **QR kôd** i četveroznamenkasti **kôd sobe**.
3. Igrači na mobitelima skeniraju QR kôd ili na stranici s igrama dodirnu **„Igraš s mobitela? Pridruži se”** i upišu kôd i nadimak. Imena se odmah pojave na TV-u.
4. Kad su svi mobiteli spojeni, na TV-u pokreni igru gumbom **Kreni**.

Mobitel prikazuje i cijelu ploču, istu kao TV, s figurama, vlasnicima nekretnina i vilama. Dodirom na ploču ona se povećava, pa je možeš pomicati prstom. Kad si na redu, mobitel zavibrira i pokaže tvoje gumbe, npr. „Baci kockice”, „Kupi za 260 €”, „Gradi vilu” ili „Figura 2 → 14. polje”. Ostali vide čiji je red. U Kvartu mobitel prikazuje i tvoj novac, nekretnine, vile i zadnji događaj, a u Čovječe gdje su ti figure. Na istoj igri mogu biti i računalni igrači i igrači koji igraju izravno na TV-u.

- **Brzina:** preko pločice R4 potez stigne na TV za otprilike 1–2 sekunde, jer pločica obrađuje jedan zahtjev u isto vrijeme. Preko `server.js` stigne gotovo trenutno.
- **Ako se mobitel odspoji:** isti mobitel se ponovnim otvaranjem sobe vraća na svoje mjesto. Ako netko ode, na TV-u u pauzi odaberi **„Igraj poteze mobitela na TV-u”**.
- **Jedna soba:** istovremeno može biti otvorena samo jedna soba. Soba se zatvara kad TV izađe iz igre.

**Upravljanje radi na sva tri uređaja:**
- **Laptop:** strelice ili WASD, razmak/Enter = A, X = B, Esc ili P = pauza.
- **TV:** strelice i OK na daljinskom upravljaču, Back = pauza ili povratak.
- **Joystick:** Xbox, PlayStation ili generički Bluetooth kontroler. Uparuje se u Bluetooth postavkama uređaja na kojem igraš, ne s Arduinom. Križ ili lijeva palica, A/✕ = A, B/○ = B, Start = pauza. Spojeni kontroler prikazuje se na dnu stranice s igrama.
- **Mobitel:** na zaslonu se pojavljuju tipke za smjer te A i B. U Pingu, Ciglama i Svemircima reket ili brod možeš pomicati i prstom po igri. Gumb ⛶ otvara igru preko cijelog zaslona.

**Ljestvica:** ispod igara prikazuje se prvih 5 rezultata za svaku igru u tekućem kvartalu (1. 1. – 31. 3., 1. 4. – 30. 6., 1. 7. – 30. 9., 1. 10. – 31. 12.). Kad rezultat uđe među prvih 5, igra traži nadimak. Ponuđeni su i ranije upisani nadimci, pa na TV-u ili s joystickom ne moraš tipkati. Na početku novog kvartala ljestvica kreće ispočetka, a prvaci prošlog kvartala ostaju prikazani ispod nje. Ljestvica se sprema na pločicu R4 (u EEPROM, pa ostaje i nakon gašenja) ili u `data/scores.json` kad koristiš `server.js`, pa je ista na svim uređajima. Bez poslužitelja, npr. u demo načinu iz datoteke, sprema se samo u pregledniku.

Osobni rekord („Tvoj rekord”) pamti se posebno na svakom uređaju. Zvuk se uključuje i isključuje gumbom u kutu stranice s igrama.

Tvoj Philips TV vjerojatno ne podržava joystick u pregledniku, ali daljinski upravljač radi kao kontroler.

## 4. Primjeri spajanja

| Uređaj | Spajanje |
|---|---|
| LED | pin → otpornik 220 Ω → LED → GND |
| Relejni modul | VCC → 5V, GND → GND, IN → pin. Većina modula pali se na LOW, pa u widgetu uključi **Obrnuta logika** |
| Reed prekidač (vrata) | jedan kraj → pin, drugi → GND, u widgetu uključen **pull-up** |
| PIR senzor | VCC → 5V, GND → GND, OUT → pin, **pull-up isključen** |
| LDR (svjetlina) | 5V → LDR → A0 → otpornik 10 kΩ → GND |
| LM35 | lijevo 5V, sredina → A1, desno GND |
| Servo | crvena → 5V, smeđa → GND, narančasta → pin. Za više servo motora koristi vanjsko napajanje od 5 V sa zajedničkim GND-om |
| LED traka 12 V | preko logičkog MOSFET-a (npr. IRLZ44N) na PWM pin |

> ⚠ Za 230 V koristi samo gotove, izolirane relejne module i ne radi na uređaju pod naponom.

## 5. Ograničenja

- Pinovi **D0 i D1** služe za USB komunikaciju i ne smiju se koristiti.
- **Samo UNO R3:** dok je spojen barem jedan servo, PWM na D9 i D10 ne radi. Sučelje na to upozorava, a na R4 to upozorenje ne prikazuje.
- Podržan je jedan DHT senzor. Najviše servo motora: 4 na R3, 6 na R4 (`MAX_SERVOS`).
- R4 WiFi obrađuje jedan HTTP zahtjev u isto vrijeme. Za nekoliko mobitela i računala to je dovoljno, a sučelje provjerava stanje otprilike svake 0,8 s.
- Sučelje na R4 nema zaporku, pa ga može otvoriti svatko u tvojoj WiFi mreži. Ne otvaraj ga prema internetu (port forwarding).
- Kad se USB veza otvori, R3 se resetira (oko 2 s). Nakon toga sučelje samo ponovno pošalje postavke pinova.

## 6. Protokol (za proširenja)

Naredbe su tekstualne, jedna po retku, na 115200 baud:

```
M <pin> <O|I|U|W|S|H|N> [init]   način rada pina
D <pin> <0|1>                    digitalni izlaz
W <pin> <0-255>                  PWM
S <pin> <0-180>                  servo
P <pin> <ms>                     impuls
R / ?                            stanje / identifikacija
```

Arduino svakih 500 ms, i odmah nakon svake promjene, šalje:
`{"v":[vrijednosti D0–D13],"a":[A0–A5],"m":"XXNNO…","up":sekunde}`

## Struktura

```
SmartHomeD/
├─ firmware/SmartHomeD_R4/              UNO R4 WiFi (WiFi poslužitelj + ugrađeno sučelje)
│  ├─ SmartHomeD_R4.ino  arduino_secrets.h
│  └─ web_assets.h                      generira ga tools/build-r4.js
├─ firmware/SmartHomeD/SmartHomeD.ino   UNO R3 (USB)
├─ tools/build-r4.js                    pakira public/ u firmware za R4
├─ src/                                 izvorni kod sučelja (app.js, sim.js, compat.js)
├─ public/                              gotovo web sučelje (generira npm run build)
│  ├─ index.html  style.css  app.js
│  └─ sim.js                            simulirani Arduino za demo način
├─ tools/build-web.js                   prevodi src/ u public/ (podrška za starije preglednike)
├─ server.js                            poslužitelj (USB ↔ WebSocket)
└─ data/layout.json                     spremljeni raspored (nastaje sam)
```

Za HTTP API na R4 (`/api/state`, `/api/cmd`, `/api/layout`) pogledaj zaglavlje `SmartHomeD_R4.ino`.
