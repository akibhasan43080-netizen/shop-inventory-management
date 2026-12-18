import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PARENT_CATEGORY_ORDER,
  getParentCategoryLabel,
  getParentCategorySearchKeywords,
  getSubCategoryLabel,
} from './categories';
import { INITIAL_CATEGORIES } from '../data/initialData';

test('PARENT_CATEGORY_ORDER includes all 6 divisions (5 garment + FABRIC) and fresh-start INITIAL_CATEGORIES is empty', () => {
  assert.deepEqual(PARENT_CATEGORY_ORDER, ['MALE', 'FEMALE', 'BOYS', 'GIRLS', 'KIDS', 'FABRIC']);
  assert.deepEqual(INITIAL_CATEGORIES, []);
});

test('getParentCategoryLabel localizes all 6 categories cleanly in EN and BN', () => {
  assert.equal(getParentCategoryLabel('MALE', 'en'), 'Male');
  assert.equal(getParentCategoryLabel('FEMALE', 'en'), 'Female');
  assert.equal(getParentCategoryLabel('BOYS', 'en'), 'Boys');
  assert.equal(getParentCategoryLabel('GIRLS', 'en'), 'Girls');
  assert.equal(getParentCategoryLabel('KIDS', 'en'), 'Kids');
  assert.equal(getParentCategoryLabel('FABRIC', 'en'), 'Fabric');

  assert.equal(getParentCategoryLabel('MALE', 'bn'), 'পুরুষ');
  assert.equal(getParentCategoryLabel('FEMALE', 'bn'), 'মহিলা');
  assert.equal(getParentCategoryLabel('BOYS', 'bn'), 'ছেলে');
  assert.equal(getParentCategoryLabel('GIRLS', 'bn'), 'মেয়ে');
  assert.equal(getParentCategoryLabel('KIDS', 'bn'), 'শিশু');
  assert.equal(getParentCategoryLabel('FABRIC', 'bn'), 'ছিট কাপড়');
});

test('getParentCategorySearchKeywords includes Bengali and English terms for BOYS, GIRLS, and FABRIC', () => {
  assert.ok(getParentCategorySearchKeywords('BOYS').includes('ছেলে'));
  assert.ok(getParentCategorySearchKeywords('BOYS').includes('boys'));
  assert.ok(getParentCategorySearchKeywords('GIRLS').includes('মেয়ে'));
  assert.ok(getParentCategorySearchKeywords('GIRLS').includes('girls'));
  assert.ok(getParentCategorySearchKeywords('FABRIC').includes('ছিট কাপড়'));
  assert.ok(getParentCategorySearchKeywords('FABRIC').includes('gauge'));
});

test('getSubCategoryLabel localizes starter BOYS and GIRLS sub-categories in Bengali', () => {
  assert.equal(getSubCategoryLabel('Boys Panjabi & Shirts', 'bn'), 'ছেলেদের পাঞ্জাবি ও শার্ট');
  assert.equal(getSubCategoryLabel('Girls Frock & Dress', 'bn'), 'মেয়েদের ফ্রক ও ড্রেস');
  assert.equal(getSubCategoryLabel('Boys Panjabi & Shirts', 'en'), 'Boys Panjabi & Shirts');
});
