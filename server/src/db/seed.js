import bcrypt from 'bcryptjs';
import { getConfig, maskDatabaseUrl } from '../config.js';
import { createPgPool, initDatabase, withTransaction } from './index.js';

export const SEED_MENU_ITEMS = [
  // Burgers
  {
    category: 'Burgers',
    name_en: 'Aloo Tikki Crunch Burger',
    name_hi: 'आलू टिक्की क्रंच बर्गर',
    description_en: 'Crispy spiced potato patty, fresh onion, tomato & tangy mint mayo in a toasted bun.',
    description_hi: 'कुरकुरी मसालेदार आलू टिक्की, ताज़ा प्याज, टमाटर और चटपटी पुदीना मेयो के साथ।',
    price_paise: 6900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 1,
    image_emoji: '🍔',
    sort_order: 1,
  },
  {
    category: 'Burgers',
    name_en: 'Double Cheese Paneer Burger',
    name_hi: 'डबल चीज़ पनीर बर्गर',
    description_en: 'Grilled herb paneer slab with double melted cheddar, lettuce & smoky chipotle sauce.',
    description_hi: 'ग्रिल्ड हर्ब पनीर, डबल चीज़ स्लाइस, लेट्यूस और स्मोकी चिपोटल सॉस।',
    price_paise: 11900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 1,
    image_emoji: '🧀',
    sort_order: 2,
  },
  {
    category: 'Burgers',
    name_en: 'Spicy Peri-Peri Veg Burger',
    name_hi: 'स्पाइसी पेरी-पेरी वेज बर्गर',
    description_en: 'Fiery peri-peri seasoned crispy patty with jalapeños and garlic aioli.',
    description_hi: 'तीखे पेरी-पेरी मसाले वाली क्रिस्पी पैटी, जलापेनो और गार्लिक सॉस।',
    price_paise: 9900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 0,
    image_emoji: '🌶️',
    sort_order: 3,
  },

  // Pizza
  {
    category: 'Pizza',
    name_en: 'Classic Margherita Pizza',
    name_hi: 'क्लासिक मार्गेरीटा पिज़्ज़ा',
    description_en: 'Hand-stretched 8-inch crust, rich house tomato sauce & 100% mozzarella cheese.',
    description_hi: 'ताज़ा 8-इंच बेस, होममेड टमाटर सॉस और भरपूर मोज़ेरेला चीज़।',
    price_paise: 14900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 1,
    image_emoji: '🍕',
    sort_order: 1,
  },
  {
    category: 'Pizza',
    name_en: 'Tandoori Paneer Makhani Pizza',
    name_hi: 'तंदूरी पनीर मखनी पिज़्ज़ा',
    description_en: 'Char-grilled paneer cubes, capsicum, red onion & creamy makhani drizzle.',
    description_hi: 'तंदूरी पनीर क्यूब्स, शिमला मिर्च, प्याज और क्रीमी मखनी ग्रेवी।',
    price_paise: 21900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 1,
    image_emoji: '🍕',
    sort_order: 2,
  },
  {
    category: 'Pizza',
    name_en: 'Farmhouse Loaded Pizza',
    name_hi: 'फार्महाउस लोडेड पिज़्ज़ा',
    description_en: 'Sweet corn, olives, capsicum, onion & oregano on bubbling cheese crust.',
    description_hi: 'स्वीट कॉर्न, ऑलिव्स, शिमला मिर्च, प्याज और ऑरिगेनो के साथ चीज़ी पिज़्ज़ा।',
    price_paise: 19900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 0,
    image_emoji: '🍕',
    sort_order: 3,
  },

  // Pasta
  {
    category: 'Pasta',
    name_en: 'Creamy Alfredo White Sauce Pasta',
    name_hi: 'क्रीमी अल्फ्रेडो व्हाइट सॉस पास्ता',
    description_en: 'Penne tossed in velvety garlic parmesan cream sauce with sweet corn & broccoli.',
    description_hi: 'क्रीमी गार्लिक व्हाइट सॉस, स्वीट कॉर्न और हर्ब्स के साथ पेने पास्ता।',
    price_paise: 13900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 1,
    image_emoji: '🍝',
    sort_order: 1,
  },
  {
    category: 'Pasta',
    name_en: 'Desi Masala Red Sauce Pasta',
    name_hi: 'देसी मसाला रेड सॉस पास्ता',
    description_en: 'Tangy roasted tomato arrabbiata infused with Indian spices & melted mozzarella.',
    description_hi: 'चटपटी टमाटर रेड सॉस, देसी मसाले और मोज़ेरेला चीज़ के साथ।',
    price_paise: 12900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 0,
    image_emoji: '🍝',
    sort_order: 2,
  },
  {
    category: 'Pasta',
    name_en: 'Pink Mix Sauce Penne',
    name_hi: 'पिंक मिक्स सॉस पास्ता',
    description_en: 'Best of both worlds — creamy white and tangy red sauce with bell peppers.',
    description_hi: 'व्हाइट और रेड सॉस का बेहतरीन मिश्रण, शिमला मिर्च और चीज़ के साथ।',
    price_paise: 14900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 0,
    image_emoji: '🥣',
    sort_order: 3,
  },

  // Chinese
  {
    category: 'Chinese',
    name_en: 'Veg Hakka Noodles',
    name_hi: 'वेज हक्का नूडल्स',
    description_en: 'Wok-tossed street-style noodles with crunchy cabbage, carrot, capsicum & soy.',
    description_hi: 'तेज़ आंच पर बने स्ट्रीट-स्टाइल नूडल्स, पत्तागोभी, गाजर और शिमला मिर्च के साथ।',
    price_paise: 10900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 1,
    image_emoji: '🍜',
    sort_order: 1,
  },
  {
    category: 'Chinese',
    name_en: 'Crispy Veg Manchurian (Dry/Gravy)',
    name_hi: 'क्रिस्पी वेज मंचूरियन',
    description_en: 'Golden vegetable dumplings tossed in garlicky ginger-soy chili glaze.',
    description_hi: 'सुनहरे वेज बॉल्स, अदरक-लहसुन और चिली-सोया सॉस में टॉस किए हुए।',
    price_paise: 11900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 1,
    image_emoji: '🥢',
    sort_order: 2,
  },
  {
    category: 'Chinese',
    name_en: 'Chilli Paneer Dry',
    name_hi: 'चिली पनीर ड्राई',
    description_en: 'Crispy battered cottage cheese cubes stir-fried with onions, chilies & peppers.',
    description_hi: 'क्रिस्पी पनीर क्यूब्स, प्याज, हरी मिर्च और शिमला मिर्च के साथ।',
    price_paise: 15900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 0,
    image_emoji: '🥡',
    sort_order: 3,
  },
  {
    category: 'Chinese',
    name_en: 'Schezwan Fried Rice',
    name_hi: 'शेज़वान फ्राइड राइस',
    description_en: 'Aromatic long-grain rice wok-fried in fiery house Schezwan sauce.',
    description_hi: 'तीखी शेज़वान सॉस और ताज़ी सब्ज़ियों के साथ फ्राइड राइस।',
    price_paise: 11900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 0,
    image_emoji: '🍚',
    sort_order: 4,
  },

  // Patties
  {
    category: 'Patties',
    name_en: 'Classic Aloo Puff Patties',
    name_hi: 'क्लासिक आलू पफ पैटीज़',
    description_en: 'Flaky golden-baked puff pastry stuffed with spiced mashed potato & peas.',
    description_hi: 'खस्ता सुनहरी पफ पेस्ट्री, मसालेदार आलू और मटर की भरावन के साथ।',
    price_paise: 3000,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 1,
    image_emoji: '🥟',
    sort_order: 1,
  },
  {
    category: 'Patties',
    name_en: 'Cheese Masala Patties',
    name_hi: 'चीज़ मसाला पैटीज़',
    description_en: 'Warm flaky patty loaded with melted cheese, onion, sev & tangy chutneys.',
    description_hi: 'गरमागरम पैटीज़ जिसमें भरा है मेल्टेड चीज़, प्याज, सेव और चटपटी चटनी।',
    price_paise: 5000,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 1,
    image_emoji: '🧀',
    sort_order: 2,
  },
  {
    category: 'Patties',
    name_en: 'Paneer Bhurji Patties',
    name_hi: 'पनीर भुर्जी पैटीज़',
    description_en: 'Crispy bakery puff filled with spiced grated paneer masala.',
    description_hi: 'मसालेदार पनीर भुर्जी से भरी खस्ता बेकरी पैटीज़।',
    price_paise: 5500,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 0,
    image_emoji: '🥐',
    sort_order: 3,
  },

  // Sandwiches
  {
    category: 'Sandwiches',
    name_en: 'Bombay Masala Grill Sandwich',
    name_hi: 'बॉम्बे मसाला ग्रिल सैंडविच',
    description_en: '3-layer toasted sandwich with spiced potato, cucumber, tomato, cheese & green chutney.',
    description_hi: 'तीसरा-लेयर ग्रिल सैंडविच मसाला आलू, खीरा, टमाटर, चीज़ और हरी चटनी के साथ।',
    price_paise: 8900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 1,
    image_emoji: '🥪',
    sort_order: 1,
  },
  {
    category: 'Sandwiches',
    name_en: 'Cheese Corn Grilled Sandwich',
    name_hi: 'चीज़ कॉर्न ग्रिल्ड सैंडविच',
    description_en: 'Golden butter-toasted bread filled with sweet corn, mayo & mozzarella.',
    description_hi: 'बटर टोस्टेड ब्रेड में स्वीट कॉर्न, मेयो और मोज़ेरेला चीज़।',
    price_paise: 9900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 0,
    image_emoji: '🥪',
    sort_order: 2,
  },
  {
    category: 'Sandwiches',
    name_en: 'Paneer Tikka Club Sandwich',
    name_hi: 'पनीर टिक्का क्लब सैंडविच',
    description_en: 'Smoky tandoori paneer, veggies and mint mayo grilled to crispy perfection.',
    description_hi: 'तंदूरी पनीर टिक्का, सब्ज़ियाँ और मिंट मेयो के साथ क्रिस्पी ग्रिल्ड सैंडविच।',
    price_paise: 12900,
    price_confirmed: 1,
    is_veg: 1,
    is_available: 1,
    is_popular: 0,
    image_emoji: '🥪',
    sort_order: 3,
  },

  // Unconfirmed-price item (must be hidden from customer menu per requirement!)
  {
    category: 'Chinese',
    name_en: 'Chef Special Combo Platter',
    name_hi: 'शेफ स्पेशल कॉम्बो प्लैटर',
    description_en: 'Seasonal platter — price pending final confirmation by management.',
    description_hi: 'सीज़नल प्लैटर — मूल्य पुष्टि के बाद उपलब्ध होगा।',
    price_paise: null,
    price_confirmed: 0,
    is_veg: 1,
    is_available: 1,
    is_popular: 0,
    image_emoji: '🍱',
    sort_order: 99,
  },
];

export async function seedDatabase(pool, options = {}) {
  const config = getConfig();
  const adminUsername = options.adminUsername || config.adminUsername;
  const adminPassword = options.adminPassword || config.adminPassword;

  if (adminUsername && adminPassword) {
    const existingAdmin = await pool.query(
      'SELECT id FROM admins WHERE username = $1',
      [adminUsername]
    );
    if (existingAdmin.rows.length === 0) {
      const hash = bcrypt.hashSync(adminPassword, 10);
      await pool.query(
        'INSERT INTO admins (username, password_hash) VALUES ($1, $2) ON CONFLICT (username) DO NOTHING',
        [adminUsername, hash]
      );
    }
  } else {
    const anyAdmin = await pool.query('SELECT COUNT(*)::int AS count FROM admins');
    if (anyAdmin.rows[0].count === 0) {
      console.warn(
        '[Seed Warning] No admin user exists and ADMIN_PASSWORD is not set. Set ADMIN_USERNAME and ADMIN_PASSWORD to create an admin account.'
      );
    }
  }

  const countRes = await pool.query('SELECT COUNT(*)::int AS count FROM menu_items');
  if (countRes.rows[0].count === 0) {
    await withTransaction(pool, async (client) => {
      for (const item of SEED_MENU_ITEMS) {
        await client.query(
          `INSERT INTO menu_items (
            category, name_en, name_hi, description_en, description_hi,
            price_paise, price_confirmed, is_veg, is_available, is_popular,
            image_emoji, sort_order
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            item.category,
            item.name_en,
            item.name_hi,
            item.description_en,
            item.description_hi,
            item.price_paise,
            item.price_confirmed,
            item.is_veg,
            item.is_available,
            item.is_popular,
            item.image_emoji,
            item.sort_order,
          ]
        );
      }
    });
  }
}

const isMain = process.argv[1] && process.argv[1].endsWith('seed.js');
if (isMain) {
  const config = getConfig();
  if (!config.databaseUrl) {
    console.error('Error: DATABASE_URL is not set in .env or environment.');
    process.exit(1);
  }
  const pool = createPgPool({
    databaseUrl: config.databaseUrl,
    pgSslDisable: config.pgSslDisable,
    nodeEnv: config.nodeEnv,
  });
  try {
    await initDatabase(pool);
    await seedDatabase(pool);
    console.log(`PostgreSQL database seeded at ${maskDatabaseUrl(config.databaseUrl)}`);
  } finally {
    await pool.end();
  }
}
