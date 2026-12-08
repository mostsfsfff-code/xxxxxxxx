/* ───────────── v3.94 · the medical dictionary of the local phonetic corrector (audiophon.js) ─────────────
   One line = one English term, optionally followed by « | » and curated Arabic spellings (separated by « ; ») that are CONFIRMED on sight.
   Every other Arabic spelling is matched by sound (audiophon.js builds the sound key of the English term itself), so most terms need no alias at all.
   The list is a plain string on purpose: adding a term is adding a line. At run time `registerTerms(["Term", "Two words | عربي"])` extends it (the student's own files do this, see audio.js). */

const RAW = `
Taenia coli | تينيا كولاي ; تنيا كولي
Appendices epiploicae | أبنديسس إيبيلويكا ; اپنديسيس ايبيلويكي
Hepatic duct | هيباتك ضغط ; هيباتيك داكت
Duodenum | ديودينام ; ديودينم ; دودينم
Gastrointestinal tract | الجسترو انتستاينال تراكت ; جاستروانتستينال تراكت
Jejunum | جيجونم ; جيجونوم
Ileum | ايليوم ; إيليم
Cecum | سيكم ; سيكوم
Colon | كولون
Ascending colon
Transverse colon
Descending colon
Sigmoid colon
Rectum | ركتم ; ريكتم
Anal canal
Appendix | ابندكس ; أبنديكس
Vermiform appendix
Haustra | هاوسترا
Mesentery | ميزنتري ; مزنتري
Mesocolon
Omentum | اومنتم ; أومنتوم
Greater omentum
Lesser omentum
Peritoneum | بيريتونيم ; بريتونيم
Parietal peritoneum
Visceral peritoneum
Peritoneal cavity
Retroperitoneal
Intraperitoneal
Esophagus | ايسوفاجس ; إيسوفاجوس
Oesophagus
Stomach
Pylorus | بايلورس ; بيلورس
Pyloric sphincter
Cardia
Fundus | فندس ; فاندس
Rugae | روجي
Lesser curvature
Greater curvature
Gastric artery
Left gastric artery
Right gastric artery
Gastroduodenal artery
Gastroepiploic artery
Celiac trunk | سيلياك ترنك
Superior mesenteric artery
Inferior mesenteric artery
Superior mesenteric vein
Inferior mesenteric vein
Portal vein | بورتال فين
Splenic vein
Splenic artery
Hepatic artery
Common hepatic duct
Cystic duct | سيستك داكت
Common bile duct | كومون بايل داكت
Bile duct
Gallbladder | جول بلادر
Liver | ليفر
Hepatic portal system
Right lobe
Left lobe
Caudate lobe
Quadrate lobe
Falciform ligament | فالسيفورم ليجامنت
Ligamentum teres
Coronary ligament
Triangular ligament
Porta hepatis | بورتا هيباتس
Hilum
Pancreas
Pancreatic duct
Head of pancreas
Body of pancreas
Tail of pancreas
Spleen | سبلين
Ampulla of Vater
Sphincter of Oddi
Hepatopancreatic ampulla
Villi | فيلاي
Microvilli
Crypts of Lieberkuhn
Peyer's patches
Plicae circulares
Ileocecal valve | ايليوسيكال فالف
Ileocecal junction
Splenic flexure
Hepatic flexure
Taeniae coli
Epiploic appendages
Teniae coli
Ligament of Treitz
Duodenojejunal flexure
Rectosigmoid junction
Pectinate line
Internal anal sphincter
External anal sphincter
Levator ani
Haemorrhoids
Hemorrhoids
Inguinal canal
Inguinal ligament
Inguinal hernia
Femoral hernia
Umbilical hernia
Linea alba | لينيا البا
Rectus abdominis
Rectus sheath
External oblique
Internal oblique
Transversus abdominis
Serosa
Mucosa | ميوكوزا
Submucosa
Muscularis externa
Muscularis mucosae
Adventitia
Lamina propria
Epithelium
Goblet cells
Enterocytes
Chyme
Chyle
Bolus
Peristalsis | بيريستالسس ; بريستالسس
Segmentation
Sphincter
Cystic artery
Hepatocytes
Kupffer cells
Sinusoids
Lobule
Hepatic lobule
Portal triad
Bile canaliculi
Bilirubin | بيليروبين
Biliary tree
Cholecystectomy
Cholecystitis
Cholelithiasis
Cirrhosis
Hepatitis
Appendicitis
Diverticulitis
Peritonitis
Pancreatitis
Gastritis
Colitis
Crohn's disease
Ulcerative colitis
Esophageal varices
Ascites
Jaundice
Portal hypertension
Pericardium
Myocardium
Endocardium
Epicardium
Atrium
Ventricle
Mitral valve
Tricuspid valve
Aortic valve
Pulmonary valve
Aorta
Vena cava
Superior vena cava
Inferior vena cava
Coronary artery
Carotid artery
Common carotid artery
Subclavian artery
Brachial artery
Radial artery
Ulnar artery
Femoral artery
Popliteal artery
Tibial artery
Pulmonary artery
Pulmonary vein
Jugular vein
Femoral vein
Saphenous vein
Cephalic vein
Basilic vein
Trachea
Bronchus
Bronchioles
Alveoli
Diaphragm
Pleura
Parietal pleura
Visceral pleura
Larynx
Pharynx
Epiglottis
Thyroid gland
Parathyroid gland
Adrenal gland
Pituitary gland
Hypothalamus
Thalamus
Cerebellum
Cerebrum
Medulla oblongata
Pons
Hippocampus
Corpus callosum
Frontal lobe
Parietal lobe
Temporal lobe
Occipital lobe
Meninges
Dura mater
Arachnoid mater
Pia mater
Cerebrospinal fluid
Vagus nerve
Phrenic nerve
Sciatic nerve
Femoral nerve
Radial nerve
Ulnar nerve
Median nerve
Brachial plexus
Lumbar plexus
Sacral plexus
Sympathetic
Parasympathetic
Kidney
Ureter
Urinary bladder
Urethra
Nephron
Glomerulus
Bowman's capsule
Loop of Henle
Renal pelvis
Renal cortex
Renal medulla
Renal artery
Renal vein
Prostate
Testis
Epididymis
Vas deferens
Uterus
Ovary
Fallopian tube
Cervix
Vagina
Placenta
Umbilical cord
Femur
Tibia
Fibula
Humerus
Radius
Ulna
Clavicle
Scapula
Sternum
Vertebra
Cervical vertebrae
Thoracic vertebrae
Lumbar vertebrae
Sacrum
Coccyx
Pelvis
Ilium
Ischium
Pubis
Patella
Calcaneus
Talus
Cancellous
Cortical bone
Sesamoid
Trabeculae
Periosteum
Endosteum
Osteoblast
Osteoclast
Osteocyte
Epiphysis
Diaphysis
Metaphysis
Articular cartilage
Synovial fluid
Synovial joint
Ligament
Tendon
Fascia
Aponeurosis
Deltoid
Biceps brachii
Triceps brachii
Pectoralis major
Latissimus dorsi
Trapezius
Gluteus maximus
Quadriceps femoris
Hamstrings
Gastrocnemius
Soleus
Psoas major
Iliacus
Lymph node
Thymus
Thoracic duct
Cisterna chyli
Hemoglobin
Erythrocyte
Leukocyte
Thrombocyte
Neutrophil
Lymphocyte
Monocyte
Eosinophil
Basophil
Platelets
Plasma
Hematocrit
Homeostasis
Anterior
Posterior
Superior
Inferior
Medial
Lateral
Proximal
Distal
Superficial
Deep
Ventral
Dorsal
Sagittal
Coronal
Transverse plane
Mitochondria
Ribosome
Endoplasmic reticulum
Golgi apparatus
Lysosome
Nucleus
Cytoplasm
Glycolysis
Insulin
Glucagon
Cortisol
Aldosterone
Epinephrine
Norepinephrine
Acetylcholine
Dopamine
Serotonin
Heparin
Warfarin
Aspirin
Paracetamol
Ibuprofen
Amoxicillin
Metformin
Furosemide
Atropine
Morphine
Diazepam
Omeprazole
Ranitidine
Mean arterial pressure
Blood pressure
Cardiac output
Stroke volume
Heart rate
Glomerular filtration rate

heart | هارت ; هرت
left | ليفت
blood | بلود
lung | لانج ; لنج
lungs | لانجس ; لنجز
two lungs | تو لانجس ; تو لانج
position | بوزيشن
cavity | كافيتي
outer | اوتر
inner | اينر ; إينر
layer | لاير ; لير
wall | وول
side wall | سايد وول
base | بيز
apex | ابكس ; ايبكس
border | بوردر
surface | سيرفس
chamber | شامبر ; تشيمبر
valve | فالف
fluid | فلويد
overload | اوفر لود ; أوفر لود
pumping | بمبينج ; بامبينج
reservoir | ريزرفوار ; ريزيرفوار
upper | ابر
lower | لوار
oxygenated | اوكسجينيتد ; أوكسيجينيتد
deoxygenated | ديوكسجينيتد ; ديأوكسجينيتد
vessels | فيسلز
cells | سيلز
tissue | تيشو
organ | اورجان
muscle | ماسل
kidney | كيدني
liver | ليفر
nerve | نيرف
gland | جلاند
level | ليفل
increase | انكريز
decrease | ديكريز
effect | افكت
function | فانكشن
structure | ستركتشر
station | استيشن
sphincter | سفنكتر ; اسفنكتر
right | رايت
`;

const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();

/* → [{ en, words, aliases: [arabic…] }] */
export function parseDict(raw) {
  const out = [];
  for (const line of String(raw || "").split("\n")) {
    const l = line.trim(); if (!l) continue;
    const [en, al] = l.split("|");
    const term = norm(en); if (!term) continue;
    out.push({ en: term, words: term.split(" ").length, aliases: al ? al.split(";").map(norm).filter(Boolean) : [] });
  }
  return out;
}

export const BASE_DICT = Object.freeze(parseDict(RAW));
