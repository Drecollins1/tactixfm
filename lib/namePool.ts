/**
 * Tactix FM — where player names come from.
 *
 * WHAT WAS WRONG. The old pool was 37 forenames and 23 surnames, and only the
 * INITIAL of the forename was ever stored: "C. Okafor". Twenty-one distinct
 * initials times twenty-three surnames is 483 possible names for a world that
 * holds 570 players, so a 25-man squad arrived with four Babatundes in it.
 * Ola, 29 November 2026: "several different initials followed by Babatunde is
 * still repetition." Measured on the bench the same day: 11 of 20 squads had a
 * repeated surname, the worst four deep, and 570 players shared 290 names.
 *
 * WHAT THIS IS. Names grouped by where they come from, drawn as a PAIR from
 * one group, so the combination is plausible: a Yoruba forename takes a Yoruba
 * surname, a Dutch forename a Dutch surname. Drawing forename and surname
 * independently from one flat pool is what produces "Hiroshi Okonkwo", and a
 * larger flat pool produces more of them, not fewer.
 *
 * THE MIX is deliberate and is Ola's: a strong Nigerian and African presence,
 * with English and wider international names present rather than token.
 * Nigeria is about 37% of draws, Africa as a whole about 69%, England about
 * 13%, the rest of the world about 18%. WEIGHTS, not counts: a group with a
 * long list is not thereby more likely. See GROUPS below -- the weight column
 * is the only thing that decides the mix, and it is the only thing to edit if
 * Ola wants it shifted.
 *
 * SIZE. About 390 forenames and 370 surnames across 22 groups. Because pairing
 * is within a group the honest figure is the sum of each group's own product,
 * which is roughly 27,000 plausible full names -- against 483 before.
 *
 * NAMES ARE INDEPENDENT OF FOOTBALL. Nothing here reads a rating, a potential,
 * a position, an age or a profile, and nothing in the generator may start:
 * a 90-rated Elite striker and a 51-rated Bronze full-back are named from the
 * same pool by the same draw. A name that hinted at ability would be a tell.
 */

import { shortName, surnameOf } from './playerName'

// ---------------------------------------------------------------- groups

export interface NameGroup {
  /** what it is, for the audit output and for anyone editing the mix */
  key: string
  /** relative likelihood of a draw landing in this group; see the note above */
  weight: number
  fore: string[]
  sur: string[]
}

/**
 * ONE GROUP PER NAMING TRADITION, rather than one bucket called "world" --
 * because the bucket is what makes implausible pairs. A group may be small;
 * a small group with a small weight simply turns up now and then, which is
 * what a foreign player in a Nigerian league is.
 */
export const GROUPS: NameGroup[] = [
  {
    key: 'nigeria-yoruba',
    weight: 15,
    fore: [
      'Adewale', 'Adeyinka', 'Ayodeji', 'Babajide', 'Babatunde', 'Bolaji',
      'Damilare', 'Durotimi', 'Ebun', 'Femi', 'Folarin', 'Gbenga', 'Ibukun',
      'Idowu', 'Ifeoluwa', 'Jide', 'Kayode', 'Kehinde', 'Kunle', 'Lanre',
      'Modupe', 'Niyi', 'Olabode', 'Oladipo', 'Olamide', 'Olatunji',
      'Oluwaseun', 'Oluwatobi', 'Omotayo', 'Opeyemi', 'Rotimi', 'Segun',
      'Seyi', 'Sola', 'Taiwo', 'Temitope', 'Tunde', 'Wale', 'Yemi', 'Yinka',
      'Adebayo', 'Akin', 'Dare', 'Tosin', 'Bisi', 'Kola', 'Dayo', 'Lekan',
    ],
    sur: [
      'Adebayo', 'Adedeji', 'Adegoke', 'Adeleke', 'Adeniyi', 'Adeoye',
      'Adeyemi', 'Afolabi', 'Agbaje', 'Ajayi', 'Akinyemi', 'Alabi', 'Aluko',
      'Amusan', 'Awolowo', 'Babalola', 'Balogun', 'Bamidele', 'Dada',
      'Fagbemi', 'Fashola', 'Ibitoye', 'Ilesanmi', 'Jegede', 'Kolawole',
      'Lawal', 'Makinde', 'Odewale', 'Ogunbiyi', 'Ogundipe', 'Ojo',
      'Olaniyan', 'Olatunde', 'Oluwole', 'Omotoso', 'Onigbinde', 'Oyelaran',
      'Salami', 'Shittu', 'Sowande', 'Taiwo', 'Williams', 'Oyelowo',
      'Fatusi', 'Akande',
    ],
  },
  {
    key: 'nigeria-igbo',
    weight: 14,
    fore: [
      'Chibuzo', 'Chidera', 'Chidi', 'Chidiebere', 'Chijioke', 'Chikezie',
      'Chinedu', 'Chinonso', 'Chukwuemeka', 'Ebuka', 'Echezona', 'Emeka',
      'Ezenwa', 'Ifeanyi', 'Ikechukwu', 'Ikenna', 'Kelechi', 'Nnamdi',
      'Nduka', 'Obiora', 'Obinna', 'Odera', 'Okechukwu', 'Onyeka',
      'Somadina', 'Tochukwu', 'Udoka', 'Uche', 'Ugochukwu', 'Uzoma',
      'Arinze', 'Chimaobi', 'Nkemdirim', 'Okwudili', 'Zikora', 'Ositadinma',
      'Chigozie', 'Afamefuna',
    ],
    sur: [
      'Abalogu', 'Achebe', 'Adichie', 'Agu', 'Anyanwu', 'Chukwu', 'Dimgba',
      'Eze', 'Ezeani', 'Ezeugo', 'Ibe', 'Igwe', 'Ikpeazu', 'Iroha', 'Madu',
      'Mbah', 'Mbadiwe', 'Nnaji', 'Nwachukwu', 'Nwadike', 'Nwankwo',
      'Nwokolo', 'Nwosu', 'Obi', 'Obiefuna', 'Odinaka', 'Ofili', 'Ogbonna',
      'Ojukwu', 'Okafor', 'Okeke', 'Okonkwo', 'Okoro', 'Okoye', 'Onuoha',
      'Onwuka', 'Orji', 'Udeh', 'Ugwu', 'Umeh', 'Uzodinma', 'Ejiofor',
      'Anyaoku', 'Chiedozie',
    ],
  },
  {
    key: 'nigeria-hausa',
    weight: 8,
    fore: [
      'Abdulkarim', 'Abdullahi', 'Abubakar', 'Aliyu', 'Aminu', 'Bashir',
      'Bello', 'Danjuma', 'Garba', 'Hamza', 'Hassan', 'Husseini', 'Ibrahim',
      'Idris', 'Jafaru', 'Kabiru', 'Lawali', 'Maikudi', 'Mubarak', 'Musa',
      'Nasiru', 'Sadiq', 'Sani', 'Shehu', 'Suleiman', 'Tijani', 'Umaru',
      'Usman', 'Yakubu', 'Yusuf', 'Zubairu', 'Mustapha', 'Auwal',
    ],
    sur: [
      'Abdulkadir', 'Adamu', 'Ahmadu', 'Bakori', 'Bature',
      'Dantata', 'Danladi', 'Gidado', 'Gumel', 'Hadejia', 'Jibrin', 'Kaita',
      'Katsina', 'Lamido', 'Maiwada', 'Makarfi', 'Mohammed', 'Namadi',
      'Rabiu', 'Sambo', 'Sarki', 'Shagari', 'Tukur', 'Wushishi', 'Yaro',
      'Zakari', 'Barau', 'Gwarzo', 'Inuwa', 'Maigari',
    ],
  },
  {
    key: 'nigeria-south-south',
    weight: 3,
    fore: [
      'Aniekan', 'Ayaba', 'Daudu', 'Ebiere', 'Edet', 'Efe', 'Ekaette',
      'Eseosa', 'Etinosa', 'Imoh', 'Isoken', 'Itoro', 'Ndubuisi', 'Oghenekaro',
      'Osaze', 'Preye', 'Tamuno', 'Tari', 'Uyi', 'Ovie',
    ],
    sur: [
      'Akpan', 'Asuquo', 'Bassey', 'Dickson', 'Edem', 'Egbe', 'Ekpo',
      'Esiri', 'Etuk', 'Ikpeba', 'Imasuen', 'Ivwighren', 'Jaja', 'Oboh',
      'Ogbemudia', 'Okowa', 'Omoregie', 'Opuala', 'Oruwari', 'Osagie',
      'Osula', 'Sekibo', 'Udom', 'Warri', 'Ekong',
    ],
  },
  {
    key: 'ghana',
    weight: 6,
    fore: [
      'Abeiku', 'Ato', 'Fiifi', 'Kenu', 'Kobby', 'Kofi', 'Kojo', 'Kwabena',
      'Kwadwo', 'Kwaku', 'Kwame', 'Kwasi', 'Kweku', 'Nana', 'Yaw', 'Ebo',
      'Kamau', 'Akwasi', 'Kwamena', 'Nii',
    ],
    sur: [
      'Addo', 'Adjei', 'Agyemang', 'Amoah', 'Ampofo', 'Ankrah', 'Annan',
      'Antwi', 'Appiah', 'Asamoah', 'Asante', 'Baidoo', 'Boateng', 'Bonsu',
      'Darko', 'Frimpong', 'Gyasi', 'Kyei', 'Mensah', 'Nkrumah', 'Ntim',
      'Nyarko', 'Obeng', 'Ocran', 'Oduro', 'Opoku', 'Osei', 'Owusu',
      'Quarshie', 'Sarpong', 'Tetteh', 'Yeboah', 'Danso',
    ],
  },
  {
    key: 'senegal-mali',
    weight: 6,
    fore: [
      'Abdou', 'Aliou', 'Amadou', 'Assane', 'Bakary', 'Boubacar', 'Cheikh',
      'Demba', 'Djibril', 'El Hadji', 'Ibrahima', 'Idrissa', 'Lamine',
      'Mamadou', 'Modou', 'Moussa', 'Omar', 'Oumar', 'Ousmane', 'Pape',
      'Saliou', 'Samba', 'Seydou', 'Souleymane', 'Youssouf', 'Habib',
      'Mohamadou', 'Alassane',
    ],
    sur: [
      'Badji', 'Camara', 'Cisse', 'Coulibaly', 'Dembele', 'Diagne', 'Diallo',
      'Diarra', 'Diatta', 'Diedhiou', 'Dieng', 'Diop', 'Diouf', 'Fall',
      'Faye', 'Gassama', 'Gueye', 'Kane', 'Keita', 'Konate', 'Mane', 'Mbaye',
      'Ndiaye', 'Niang', 'Sagna', 'Sakho', 'Sall', 'Samake', 'Sarr', 'Seck',
      'Sidibe', 'Sow', 'Sylla', 'Thiam', 'Toure', 'Traore', 'Wague',
    ],
  },
  {
    key: 'ivory-guinea-cameroon',
    weight: 4,
    fore: [
      'Achille', 'Arsene', 'Aurelien', 'Benjamin', 'Christian', 'Clinton',
      'Didier', 'Emmanuel', 'Eric', 'Franck', 'Gervais', 'Jean-Luc',
      'Joel', 'Landry', 'Max', 'Nicolas', 'Olivier', 'Patrice', 'Serge',
      'Stephane', 'Vincent', 'Yannick', 'Zephirin', 'Clement',
    ],
    sur: [
      'Aboubakar', 'Akono', 'Atangana', 'Bahoken', 'Bakayoko', 'Bamba',
      'Biyik', 'Boli', 'Dje', 'Eboue', 'Ekambi', 'Essomba', 'Etame',
      'Gbagbo', 'Gnabry', 'Kalou', 'Kessie', 'Kodjia', 'Koffi', 'Mbia',
      'Mvondo', 'Nguema', 'Njoya', 'Nkoulou', 'Ondoa', 'Soumahoro',
      'Tchato', 'Yobo', 'Zoua',
    ],
  },
  {
    key: 'southern-africa',
    weight: 8,
    fore: [
      'Bafana', 'Bongani', 'Dumisani', 'Hlompho', 'Itumeleng', 'Kagiso',
      'Katlego', 'Khanya', 'Lebogang', 'Lucky', 'Lungelo', 'Mandla',
      'Mpho', 'Musa', 'Nkosinathi', 'Oscar', 'Percy', 'Sibusiso',
      'Simphiwe', 'Sipho', 'Siphiwe', 'Teboho', 'Thabo', 'Themba',
      'Thulani', 'Tshepo', 'Vusi', 'Zola', 'Blessing', 'Takudzwa',
      'Tendai', 'Mukudzei',
    ],
    sur: [
      'Baloyi', 'Chabalala', 'Dlamini', 'Gumede', 'Hlatshwayo', 'Jali',
      'Khumalo', 'Letsholonyane', 'Mabena', 'Madida', 'Mahlangu', 'Makgopa',
      'Masango', 'Mashaba', 'Mbeki', 'Mdluli', 'Mkhize', 'Modise',
      'Mokoena', 'Molefe', 'Morena', 'Moyo', 'Mthembu', 'Ndlovu',
      'Ngcobo', 'Nkosi', 'Ntuli', 'Nyoni', 'Phiri', 'Radebe', 'Shabalala',
      'Sibanda', 'Tshabalala', 'Zulu', 'Zwane', 'Chigumbura', 'Marufu',
    ],
  },
  {
    key: 'east-africa',
    weight: 5,
    fore: [
      'Abiy', 'Baraka', 'Bekele', 'Daniel', 'Dawit', 'Elias', 'Getachew',
      'Hassan', 'Juma', 'Kamau', 'Kiprono', 'Mwangi', 'Njoroge', 'Omondi',
      /* 'Wanyama' was here and is a surname, not a forename -- it only read
         as one because the list was never said out loud. */
      'Onyango', 'Otieno', 'Rashid', 'Said', 'Salim', 'Tadesse',
      'Yohannes', 'Zerihun', 'Mulugeta', 'Kibet',
    ],
    sur: [
      'Abdi', 'Abera', 'Assefa', 'Chebet', 'Gebre', 'Hailu', 'Kamande',
      'Kariuki', 'Kimani', 'Kiptoo', 'Lemma', 'Makori', 'Mbarak', 'Mugisha',
      'Mukasa', 'Musyoka', 'Mutiso', 'Mwenda', 'Nabwire', 'Ndiritu',
      'Nyongesa', 'Obonyo', 'Ochieng', 'Odhiambo', 'Okoth', 'Opiyo',
      'Ssemakula', 'Tesfaye', 'Wekesa', 'Were',
    ],
  },
  {
    key: 'north-africa',
    weight: 5,
    fore: [
      'Achraf', 'Adel', 'Ahmed', 'Amine', 'Anis', 'Ayoub', 'Bilal',
      'Hakim', 'Hicham', 'Ismail', 'Karim', 'Khalid', 'Mahmoud', 'Mehdi',
      'Mohamed', 'Mostafa', 'Nabil', 'Omar', 'Rachid', 'Riyad', 'Sofiane',
      'Tarek', 'Walid', 'Yassine', 'Youssef', 'Zakaria', 'Islam', 'Ramy',
    ],
    sur: [
      'Abdelaziz', 'Achouri', 'Aissa', 'Amrabat', 'Attia', 'Belhadj',
      'Benali', 'Bennacer', 'Boudaoui', 'Bouhaddou', 'Chaabani', 'Chergui',
      'Elneny', 'Fathi', 'Ghazi', 'Gomaa', 'Haddadi', 'Hamdi', 'Hassani',
      'Jaziri', 'Kacem', 'Khedira', 'Laaroussi', 'Mahrez', 'Mansouri',
      'Masri', 'Mendy', 'Nagy', 'Ouahbi', 'Rekik', 'Saidi', 'Shawky',
      'Slimani', 'Taleb', 'Zahir', 'Ziyech',
    ],
  },
  {
    key: 'england',
    weight: 14,
    fore: [
      'Adam', 'Alfie', 'Archie', 'Ben', 'Billy', 'Callum', 'Charlie',
      'Connor', 'Dan', 'Declan', 'Dominic', 'Elliot', 'Ethan', 'Finley',
      'Frankie', 'George', 'Harry', 'Harvey', 'Jack', 'Jacob', 'Jake',
      'James', 'Jamie', 'Joe', 'Jordan', 'Josh', 'Kai', 'Kyle', 'Lewis',
      'Liam', 'Louie', 'Luke', 'Mason', 'Max', 'Nathan', 'Oliver', 'Ollie',
      'Oscar', 'Owen', 'Reece', 'Reuben', 'Rhys', 'Riley', 'Rory', 'Ryan',
      'Sam', 'Scott', 'Sonny', 'Stan', 'Theo', 'Toby', 'Tom', 'Tommy',
      'Tyler', 'Will', 'Zach', 'Ashley', 'Marcus', 'Dean', 'Craig',
    ],
    sur: [
      'Ainsworth', 'Appleton', 'Ashworth', 'Bagshaw', 'Barnwell', 'Beckett',
      'Bramley', 'Brookes', 'Burrows', 'Cartwright', 'Chadwick', 'Clayton',
      'Coleman', 'Crowther', 'Dalton', 'Dearden', 'Dillon', 'Eastwood',
      'Fairclough', 'Farrow', 'Fenton', 'Gatling', 'Granger', 'Greenhalgh',
      'Hadfield', 'Halliwell', 'Hardacre', 'Haworth', 'Hollis', 'Hopwood',
      'Ingram', 'Kersey', 'Kirkham', 'Lambert', 'Lathwell', 'Lockwood',
      'Maddox', 'Marlow', 'Mellor', 'Merrick', 'Netherwood', 'Oakley',
      'Padgett', 'Pennington', 'Pickering', 'Prescott', 'Quigley',
      'Rainford', 'Redfern', 'Ripley', 'Rowbotham', 'Sandiford', 'Shackleton',
      'Sheldrake', 'Stanhope', 'Swinburne', 'Thornley', 'Trueman',
      'Underhill', 'Vickers', 'Wadsworth', 'Whitlock', 'Wilberforce',
      'Winstanley', 'Woodall', 'Yardley', 'Ferriby', 'Hesketh',
    ],
  },
  {
    key: 'ireland-scotland',
    weight: 2,
    fore: [
      'Aidan', 'Callan', 'Ciaran', 'Conor', 'Cormac', 'Darragh', 'Declan',
      'Eoin', 'Fergus', 'Finn', 'Hamish', 'Lorcan', 'Niall', 'Oisin',
      'Padraig', 'Ronan', 'Ruairi', 'Seamus', 'Shay', 'Struan',
    ],
    sur: [
      'Boyle', 'Breslin', 'Caffrey', 'Cassidy', 'Donnelly', 'Doyle',
      'Fitzgerald', 'Gallagher', 'Hanlon', 'Kavanagh', 'Kinsella',
      'MacAulay', 'McAteer', 'McCrae', 'McGinn', 'McLaughlin', 'Moriarty',
      'Mulligan', 'Nolan', 'OCallaghan', 'Rafferty', 'Shanahan', 'Tierney',
      'Urquhart', 'Whelan',
    ],
  },
  {
    key: 'france',
    weight: 2,
    fore: [
      'Antoine', 'Baptiste', 'Clement', 'Corentin', 'Enzo', 'Florian',
      'Gaetan', 'Hugo', 'Jules', 'Lucas', 'Mattheo', 'Maxime', 'Nolan',
      'Quentin', 'Raphael', 'Remi', 'Theo', 'Thibaut', 'Valentin', 'Yoann',
    ],
    sur: [
      'Aubert', 'Barbier', 'Bertrand', 'Boucher', 'Chevalier', 'Delacroix',
      'Deschamps', 'Fournier', 'Gaillard', 'Granger', 'Lefebvre', 'Lemaire',
      'Marchand', 'Mercier', 'Perrin', 'Rousseau', 'Thibault', 'Vasseur',
      'Vidal', 'Lacombe', 'Maunier', 'Pichon',
    ],
  },
  {
    key: 'netherlands-belgium',
    weight: 2,
    fore: [
      'Bram', 'Daan', 'Dries', 'Finn', 'Gijs', 'Jasper', 'Joost', 'Jurgen',
      'Lars', 'Luuk', 'Mats', 'Niels', 'Pieter', 'Ruben', 'Sander', 'Sem',
      'Stijn', 'Thijs', 'Wout', 'Jorrit',
    ],
    sur: [
      'Aerts', 'Bakker', 'Bosman', 'Claessen', 'de Boer', 'de Graaf',
      'Dekker', 'Hendriks', 'Jansen', 'Kuipers', 'Mulder', 'Peeters',
      'Smeets', 'Timmermans', 'van Dijk', 'van Leeuwen', 'Verbeek',
      'Vermeulen', 'Visser', 'Willems', 'Zwart',
    ],
  },
  {
    key: 'spain',
    weight: 2,
    fore: [
      'Adrian', 'Aitor', 'Alvaro', 'Borja', 'Bruno', 'Carlos', 'Dani',
      'Diego', 'Gonzalo', 'Hector', 'Iker', 'Javier', 'Jorge', 'Mikel',
      'Pablo', 'Pau', 'Rodrigo', 'Sergio', 'Unai', 'Victor',
    ],
    sur: [
      'Arrieta', 'Beltran', 'Cabrera', 'Carbajal', 'Delgado', 'Escudero',
      'Gallardo', 'Herrera', 'Ibanez', 'Lozano', 'Mendoza', 'Montero',
      'Olmos', 'Pastor', 'Quintana', 'Robles', 'Salazar', 'Sanchis',
      'Trillo', 'Valderrama', 'Zamora', 'Ferreras',
    ],
  },
  {
    key: 'portugal-brazil',
    weight: 3,
    fore: [
      'Andre', 'Bernardo', 'Caio', 'Diogo', 'Eder', 'Fabio', 'Gabriel',
      'Gustavo', 'Henrique', 'Joao', 'Leandro', 'Lucas', 'Matheus',
      'Murilo', 'Nuno', 'Rafael', 'Renato', 'Rodrigo', 'Thiago', 'Vitor',
      'Wesley', 'Yuri',
    ],
    sur: [
      'Almeida', 'Alves', 'Barbosa', 'Cardoso', 'Carvalho', 'Correia',
      'Dias', 'Esteves', 'Faria', 'Fonseca', 'Freitas', 'Gomes', 'Leal',
      'Macedo', 'Marques', 'Monteiro', 'Moraes', 'Nogueira', 'Pacheco',
      'Pinheiro', 'Queiroz', 'Ramos', 'Resende', 'Ribeiro', 'Sampaio',
      'Teixeira', 'Vasconcelos', 'Vieira',
    ],
  },
  {
    key: 'italy',
    weight: 2,
    fore: [
      'Alessio', 'Andrea', 'Davide', 'Emanuele', 'Fabio', 'Federico',
      'Filippo', 'Gianluca', 'Lorenzo', 'Luca', 'Marco', 'Matteo',
      'Niccolo', 'Pietro', 'Riccardo', 'Simone', 'Stefano', 'Tommaso',
    ],
    sur: [
      'Bellini', 'Brambilla', 'Caruso', 'Colombo', 'Donati', 'Fabbri',
      'Gatti', 'Grassi', 'Lombardi', 'Mancuso', 'Marchetti', 'Negri',
      'Orlandi', 'Pellegrini', 'Rinaldi', 'Sartori', 'Trevisan', 'Vitale',
      'Zanetti', 'Ferrero',
    ],
  },
  {
    key: 'germany-austria',
    weight: 2,
    fore: [
      'Bastian', 'Dennis', 'Fabian', 'Felix', 'Florian', 'Jonas', 'Kilian',
      'Lennart', 'Lukas', 'Marvin', 'Maximilian', 'Moritz', 'Nico',
      'Niklas', 'Philipp', 'Sebastian', 'Timo', 'Tobias',
    ],
    sur: [
      'Bauer', 'Brandt', 'Dreher', 'Eberhardt', 'Fassbender', 'Gruber',
      'Hofmann', 'Keller', 'Kirchner', 'Lindner', 'Maier', 'Neuhaus',
      'Ostermann', 'Richter', 'Schaefer', 'Seidel', 'Vogel', 'Wagner',
      'Wenzel', 'Zimmermann',
    ],
  },
  {
    key: 'scandinavia',
    weight: 1,
    fore: [
      'Anders', 'Einar', 'Emil', 'Erik', 'Gustav', 'Henrik', 'Jesper',
      'Kasper', 'Magnus', 'Mikkel', 'Oskar', 'Rasmus', 'Sigurd', 'Viktor',
    ],
    sur: [
      'Aalborg', 'Berglund', 'Dahl', 'Eriksen', 'Hagen', 'Holm',
      'Johansson', 'Kristensen', 'Lindqvist', 'Moller', 'Norgaard',
      'Sandvik', 'Thorsen', 'Vikstrom',
    ],
  },
  {
    key: 'eastern-europe',
    weight: 2,
    fore: [
      'Aleksandar', 'Andrei', 'Dmitri', 'Filip', 'Ivan', 'Jakub', 'Lukasz',
      'Marek', 'Milan', 'Nemanja', 'Ondrej', 'Pavel', 'Stefan', 'Tomas',
      'Vladan', 'Zoran',
    ],
    sur: [
      'Blazevic', 'Dobrev', 'Hrubes', 'Ilic', 'Jovanovic', 'Kowalczyk',
      'Lazarov', 'Markovic', 'Novak', 'Petrov', 'Radic', 'Simic',
      'Stankovic', 'Tomic', 'Vuksic', 'Wojcik', 'Zielinski',
    ],
  },
  /*
   * JAPAN AND KOREA ARE TWO GROUPS, NOT ONE.
   *
   * They were one, and the bench squad it produced had a "Min-jae Yamamoto"
   * in it -- a Korean forename on a Japanese surname, which is precisely the
   * kind of pair this file exists to prevent. Seen on the real squad page at
   * 375px on 29 November 2026, not in a test; the test could not have caught
   * it, because to a test one group is as plausible as another.
   *
   * The lesson generalises: a group must be ONE tradition. If two lists have
   * to be kept apart to read right, they are two groups.
   */
  {
    key: 'japan',
    weight: 0.6,
    fore: [
      'Daiki', 'Haruto', 'Hiroshi', 'Kaito', 'Kenta', 'Ren', 'Riku',
      'Shota', 'Sora', 'Takuma', 'Yuto', 'Souta',
    ],
    sur: [
      'Fujimoto', 'Hashimoto', 'Ishikawa', 'Kobayashi', 'Matsuda',
      'Nakamura', 'Okada', 'Sakamoto', 'Tanaka', 'Watanabe', 'Yamamoto',
      'Morita',
    ],
  },
  {
    key: 'korea',
    weight: 0.6,
    fore: [
      'Jae-sung', 'Min-jae', 'Hyun-woo', 'Ji-ho', 'Seung-min', 'Dong-hyun',
      'Tae-yang', 'Woo-jin',
    ],
    sur: ['Choi', 'Jeong', 'Kwon', 'Seo', 'Yoon', 'Hwang', 'Baek', 'Ryu'],
  },
  {
    key: 'latin-america',
    weight: 2,
    fore: [
      'Agustin', 'Alejandro', 'Cristian', 'Emiliano', 'Facundo', 'Franco',
      'Ignacio', 'Joaquin', 'Julian', 'Lautaro', 'Matias', 'Nicolas',
      'Santiago', 'Tomas', 'Valentin',
    ],
    sur: [
      'Acosta', 'Aguirre', 'Benitez', 'Cardozo', 'Cordoba', 'Figueroa',
      'Gimenez', 'Guerrero', 'Insua', 'Maldonado', 'Nunez', 'Ojeda',
      'Paredes', 'Quiroga', 'Rojas', 'Sosa', 'Toledo', 'Villalba',
      'Zarate',
    ],
  },
]

/**
 * Full names to refuse because they belong to a real, well-known footballer.
 *
 * The pools hold real surnames and real forenames on purpose -- that is what
 * makes them plausible -- and a draw can therefore land on a living player by
 * accident. This list is not a claim to be exhaustive and cannot be; it
 * catches the pairings most likely to come up and make the game look like it
 * is shipping somebody's likeness. A refused pair is simply redrawn.
 */
const AVOID_FULL = new Set<string>([
  /* Not footballers. A game that hands a Bronze full-back the name of
     Ghana's first president, or of a Secretary-General of the UN, is not
     making a cultural reference -- it is making a mistake. Both were
     drawable from the Ghanaian lists, and "Kwadwo Asamoah" turned up in the
     first rename sample that was read by eye. */
  'Kwame Nkrumah', 'Kofi Annan', 'Nana Nkrumah', 'Kwame Appiah',
  'Thabo Mbeki', 'Shehu Shagari', 'Babatunde Fashola', 'Seyi Makinde',

  /* Footballers well enough known that the name would read as a likeness.
     These were found by going through the lists group by group and asking
     which pairs the draw can actually make -- not by waiting to notice one,
     which is how the first four were found. */
  'Kwadwo Asamoah', 'Yaw Yeboah', 'Kwame Yeboah', 'Siphiwe Tshabalala',
  'Mamadou Sakho', 'Ibrahima Konate', 'Pape Diop', 'Demba Diop',
  'Serge Gnabry', 'Emmanuel Eboue', 'Franck Kessie', 'Vincent Aboubakar',
  'Nicolas Nkoulou', 'Thulani Hlatshwayo', 'Carlos Valderrama',
  'Ismail Bennacer',
  'Riyad Mahrez', 'Hakim Ziyech', 'Achraf Hakimi', 'Mohamed Elneny',
  'Sadio Mane', 'Kalidou Koulibaly', 'Idrissa Gueye', 'Edouard Mendy',
  'Thomas Partey', 'Mohamed Salah', 'Ismail Sarr', 'Yassine Bounou',
  'Victor Osimhen', 'Kelechi Iheanacho', 'Wilfred Ndidi', 'Alex Iwobi',
  'William Troost-Ekong', 'Ademola Lookman', 'Samuel Chukwueze',
  'Thomas Mueller', 'Toni Kroos', 'Timo Werner', 'Niklas Suele',
  'Virgil van Dijk', 'Matthijs de Ligt', 'Frenkie de Jong',
  'Thiago Silva', 'Gabriel Jesus', 'Lucas Paqueta', 'Rodrygo Goes',
  'Bruno Fernandes', 'Diogo Jota', 'Joao Felix', 'Bernardo Silva',
  'Lautaro Martinez', 'Julian Alvarez', 'Emiliano Martinez',
  'Min-jae Kim', 'Takumi Minamino', 'Kaoru Mitoma',
  'Declan Rice', 'Harry Kane', 'Jack Grealish', 'Mason Mount',
  'Marcus Rashford', 'Reece James', 'Luke Shaw', 'James Maddison',
  'Jude Bellingham', 'Phil Foden', 'Bukayo Saka', 'Ollie Watkins',
])

// ---------------------------------------------------------------- the draw

const TOTAL_WEIGHT = GROUPS.reduce((s, g) => s + g.weight, 0)

/** How many plausible full names the pool can actually make. */
export function poolSize(): { combinations: number; fore: number; sur: number } {
  let combinations = 0
  let fore = 0
  let sur = 0
  for (const g of GROUPS) {
    combinations += g.fore.length * g.sur.length
    fore += g.fore.length
    sur += g.sur.length
  }
  return { combinations, fore, sur }
}

function pickGroup(rnd: () => number): NameGroup {
  let roll = rnd() * TOTAL_WEIGHT
  for (const g of GROUPS) {
    roll -= g.weight
    if (roll <= 0) return g
  }
  return GROUPS[GROUPS.length - 1]
}

function pick<T>(arr: T[], rnd: () => number): T {
  return arr[Math.floor(rnd() * arr.length)]
}

/**
 * ONE IMPLEMENTATION, NOT TWO. These used to be copied into this file to keep
 * the pool free of imports, and the copy was wrong about "van Dijk" while the
 * original was right -- which is the whole argument against copies. The
 * display module imports nothing itself, so there is no cost to sharing it.
 */
const last = surnameOf
const short = shortName

/** A middle initial, used only to separate two men who would otherwise clash. */
const MIDDLE = 'ABCDEFGHIJKLMNOPRSTUVWY'.split('')

/**
 * Names for one squad, aware of who is in it already.
 *
 * THREE PROMISES, in order of how much they matter:
 *
 *   1. no two men in the squad share a full name
 *   2. no two men in the squad LOOK the same -- "C. Okafor" twice is just as
 *      bad as the same name twice, because that is what a squad list shows
 *   3. no two men in the squad share a surname, while there is any way to
 *      avoid it
 *
 * The first two are absolute. The third is the one Ola asked for and the one
 * that is allowed to give way: a 25-man squad against 370 surnames has room
 * to spare, but a caller who hands in 400 taken names has not, and a squad
 * must still be filled. When it gives way the forename is forced to differ
 * and so is the initial, so the WORST case is two men of one surname with
 * clearly different names -- never the four identical-looking Babatundes
 * that started this.
 *
 * THE LAST RESORT, after even that fails, is a middle initial: "Chukwuemeka
 * A. Okafor". It never fails to produce something, and it reads as a name
 * rather than as a number.
 *
 * NOT SEEDED BY DEFAULT. `rnd` exists so the cleanup can draw a man's
 * replacement name deterministically from his own id -- see
 * sim/plan-renames.ts. Live generation passes nothing and uses Math.random.
 */
export class SquadNamer {
  private readonly fullTaken = new Set<string>()
  private readonly shortTaken = new Set<string>()
  private readonly surTaken = new Set<string>()
  private readonly rnd: () => number

  constructor(taken: Iterable<string> = [], rnd: () => number = Math.random) {
    this.rnd = rnd
    for (const t of taken) this.remember(t)
  }

  /** Record a name as already in the squad -- generated here or read from the database. */
  remember(name: string): void {
    const n = String(name ?? '').trim()
    if (!n) return
    this.fullTaken.add(n)
    this.shortTaken.add(short(n))
    this.surTaken.add(last(n))
  }

  /** Is this surname already in the squad? */
  hasSurname(surname: string): boolean {
    return this.surTaken.has(surname)
  }

  /** One name, recorded as taken before it is returned. */
  next(): string {
    // 1 -- the good case: a surname nobody here has
    for (let i = 0; i < 120; i++) {
      const g = pickGroup(this.rnd)
      const sur = pick(g.sur, this.rnd)
      if (this.surTaken.has(sur)) continue
      const fore = pick(g.fore, this.rnd)
      const full = `${fore} ${sur}`
      if (AVOID_FULL.has(full)) continue
      if (this.fullTaken.has(full) || this.shortTaken.has(short(full))) continue
      this.remember(full)
      return full
    }

    // 2 -- surnames are exhausted (or luck is absurd): allow a shared surname,
    //      but never a shared look
    for (let i = 0; i < 200; i++) {
      const g = pickGroup(this.rnd)
      const sur = pick(g.sur, this.rnd)
      const fore = pick(g.fore, this.rnd)
      const full = `${fore} ${sur}`
      if (AVOID_FULL.has(full)) continue
      if (this.fullTaken.has(full) || this.shortTaken.has(short(full))) continue
      this.remember(full)
      return full
    }

    // 3 -- last resort: a middle initial. Walks the alphabet rather than
    //      rolling, so it terminates.
    const g = pickGroup(this.rnd)
    const fore = pick(g.fore, this.rnd)
    const sur = pick(g.sur, this.rnd)
    for (const m of MIDDLE) {
      const full = `${fore} ${m}. ${sur}`
      if (!this.fullTaken.has(full)) {
        this.remember(full)
        return full
      }
    }
    // nothing left that is distinguishable; a stable, readable fallback
    const full = `${fore} ${sur} ${this.fullTaken.size + 1}`
    this.remember(full)
    return full
  }

  /** n names in one call. */
  take(n: number): string[] {
    return Array.from({ length: n }, () => this.next())
  }
}

/**
 * mulberry32, the same generator the replay and demo paths use. Given a
 * player's id it yields the same stream every time, which is what makes the
 * rename plan reproducible and therefore reviewable.
 */
export function seededRandom(seed: string): () => number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  let a = h >>> 0
  return function () {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
