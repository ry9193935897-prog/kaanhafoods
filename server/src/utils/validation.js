import { z } from 'zod';
import { FOOD_CATEGORIES, ORDER_STATUSES } from '../db/index.js';

/**
 * Normalizes Indian mobile numbers (e.g. "+91 82679 35897", "08267935897", "8267935897")
 * to a clean 10-digit string starting with 6-9.
 */
export function normalizeIndianMobile(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export const createOrderSchema = z.object({
  customer_name: z
    .string()
    .trim()
    .min(2, 'Please enter your full name (at least 2 characters).')
    .max(80, 'Name must be under 80 characters.'),
  customer_mobile: z
    .string()
    .transform(normalizeIndianMobile)
    .refine((val) => /^[6-9]\d{9}$/.test(val), {
      message: 'Please enter a valid 10-digit Indian mobile number.',
    }),
  allergy_notes: z.string().trim().max(300, 'Allergy notes must be under 300 characters.').optional().default(''),
  special_instructions: z
    .string()
    .trim()
    .max(400, 'Special instructions must be under 400 characters.')
    .optional()
    .default(''),
  order_source: z.enum(['web', 'qr']).optional().default('web'),
  table_label: z.string().trim().max(40).optional().default(''),
  language: z.enum(['en', 'hi']).optional().default('en'),
  payment_method: z.enum(['razorpay', 'whatsapp']),
  items: z
    .array(
      z.object({
        menu_item_id: z.number().int().positive(),
        quantity: z.number().int().min(1).max(50),
      })
    )
    .min(1, 'Your cart is empty. Please add at least one item.')
    .max(50),
});

export const verifyRazorpaySchema = z.object({
  order_code: z.string().trim().min(3).max(40),
  razorpay_order_id: z.string().trim().min(3).max(100),
  razorpay_payment_id: z.string().trim().min(3).max(100),
  razorpay_signature: z.string().trim().min(10).max(200),
});

export const failRazorpaySchema = z.object({
  order_code: z.string().trim().min(3).max(40),
  razorpay_order_id: z.string().trim().max(100).optional(),
  reason: z.string().trim().max(300).optional().default('Payment cancelled or failed'),
});

export const adminLoginSchema = z.object({
  username: z.string().trim().min(1, 'Username is required').max(60),
  password: z.string().min(1, 'Password is required').max(120),
});

export const updateOrderStatusSchema = z.object({
  status: z.enum(ORDER_STATUSES),
  prep_time_minutes: z.number().int().min(1).max(180).nullable().optional(),
  rejection_reason: z.string().trim().max(250).optional().default(''),
});

export const menuItemSchema = z.object({
  category: z.enum(FOOD_CATEGORIES),
  name_en: z.string().trim().min(2).max(120),
  name_hi: z.string().trim().min(1).max(120),
  description_en: z.string().trim().max(400).optional().default(''),
  description_hi: z.string().trim().max(400).optional().default(''),
  price_rupees: z.union([z.number().nonnegative().max(100000), z.null()]).optional(),
  price_confirmed: z.boolean().optional().default(false),
  is_veg: z.boolean().optional().default(true),
  is_available: z.boolean().optional().default(true),
  is_popular: z.boolean().optional().default(false),
  image_emoji: z.string().trim().min(1).max(10).optional().default('🍽️'),
  sort_order: z.number().int().min(0).max(9999).optional().default(0),
});

export const menuItemPatchSchema = menuItemSchema.partial();
