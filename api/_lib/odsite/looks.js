// The 14 looks a paid client picks from. Keys match the picker on creativelygrow.com.
// A look = Google Fonts URL + hero style + looks/<key>.css (colors, type, small flavor rules).
const G = 'https://fonts.googleapis.com/css2?display=swap&family=';
module.exports = {
  voltway:     { name: 'Strong & Direct',   fits: 'Electricians, plumbers, contractors', hero: 'overlay', fonts: G + 'Archivo:wght@500;700;900&family=Inter:wght@400;600;700' },
  gulfair:     { name: 'Cool & Urgent',     fits: 'HVAC, plumbing, repair',              hero: 'overlay', fonts: G + 'Archivo+Black&family=Inter:wght@400;600;700' },
  greenline:   { name: 'Fresh & Bold',      fits: 'Lawn care, landscaping, cleaning',    hero: 'overlay', fonts: G + 'Barlow+Condensed:wght@700;800&family=Inter:wght@400;600;700' },
  ironcoast:   { name: 'Dark & Industrial', fits: 'Trucking, hauling, roofing, auto',    hero: 'overlay', fonts: G + 'Oswald:wght@500;600;700&family=Inter:wght@400;600;700' },
  harborpoint: { name: 'Classic & Trusted', fits: 'Lawyers, accountants, advisors',      hero: 'split',   fonts: G + 'Cormorant+Garamond:wght@600;700&family=Inter:wght@400;500;600;700' },
  azalea:      { name: 'Soft & Friendly',   fits: 'Dentists, clinics, medspa, salon',    hero: 'split',   fonts: G + 'Fraunces:opsz,wght@9..144,600;9..144,700&family=DM+Sans:opsz,wght@9..40,400;9..40,600;9..40,700' },
  happytails:  { name: 'Bright & Friendly', fits: 'Pets, family services, fitness',      hero: 'split',   fonts: G + 'Quicksand:wght@600;700&family=DM+Sans:opsz,wght@9..40,400;9..40,600;9..40,700' },
  sudsscruff:  { name: 'Playful & Pastel',  fits: 'Groomers, pet care, kids and family',  hero: 'split',   fonts: G + 'Fredoka:wght@500;600;700&family=Nunito:wght@400;600;700;800' },
  bayside:     { name: 'Editorial & Elegant', fits: 'Realtors, interior design, venues',  hero: 'overlay', fonts: G + 'Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,400;1,9..144,400&family=Inter:wght@400;500;600;700' },
  northgate:   { name: 'Clean & Elegant',   fits: 'Clinics, testing, professional services', hero: 'split', fonts: G + 'Fraunces:ital,opsz,wght@0,9..144,300..500;1,9..144,300..500&family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,700' },
  brightpath:  { name: 'Big & Heartfelt',   fits: 'Nonprofits, churches, community groups', hero: 'overlay', fonts: G + 'Fraunces:ital,opsz,wght@1,9..144,900&family=Nunito:wght@400;600;700;800' },
  gulfline:    { name: 'Bold & Premium',    fits: 'Luxury rentals, auto, detailing, events', hero: 'overlay', fonts: G + 'Bebas+Neue&family=Inter:wght@400;600;700' },
  lumiere:     { name: 'Soft & Calm',       fits: 'Medspa, skincare, salons, spas',     hero: 'overlay', fonts: G + 'Cormorant+Garamond:wght@600;700&family=Outfit:wght@400;500;600' },
  rooted:      { name: 'Warm & Personal',   fits: 'Coaches, fitness, wellness, therapy', hero: 'overlay', fonts: G + 'Montserrat:wght@700;900&family=Open+Sans:wght@400;600;700' },
};
