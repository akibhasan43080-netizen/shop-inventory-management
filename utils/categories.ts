import { ParentCategory } from '../types/inventory';
import { Language } from '../i18n/translations';

export const PARENT_CATEGORY_ORDER: readonly ParentCategory[] = [
  'MALE',
  'FEMALE',
  'BOYS',
  'GIRLS',
  'KIDS',
  'FABRIC',
] as const;

export function getParentCategoryLabel(
  cat: ParentCategory | 'ALL' | string,
  language: Language
): string {
  switch (cat) {
    case 'ALL':
      return language === 'bn' ? 'সকল কালেকশন' : 'All Categories';
    case 'MALE':
      return language === 'bn' ? 'পুরুষ' : 'Male';
    case 'FEMALE':
      return language === 'bn' ? 'মহিলা' : 'Female';
    case 'BOYS':
      return language === 'bn' ? 'ছেলে' : 'Boys';
    case 'GIRLS':
      return language === 'bn' ? 'মেয়ে' : 'Girls';
    case 'KIDS':
      return language === 'bn' ? 'শিশু' : 'Kids';
    case 'FABRIC':
      return language === 'bn' ? 'ছিট কাপড়' : 'Fabric';
    default:
      return cat;
  }
}

export function getSubCategoryLabel(name: string, language: Language): string {
  if (language !== 'bn') return name;
  switch (name.toLowerCase()) {
    case 'panjabi':
      return 'পাঞ্জাবি';
    case 'shirts':
      return 'শার্ট';
    case 'sharee':
      return 'শাড়ি';
    case 'kurti':
      return 'কুর্তি';
    case 'boys panjabi':
      return 'বয়েজ পাঞ্জাবি';
    case 'girls frock & kurti':
      return 'গার্লস ফ্রক ও কুর্তি';
    case 'boys panjabi & shirts':
      return 'ছেলেদের পাঞ্জাবি ও শার্ট';
    case 'girls frock & dress':
      return 'মেয়েদের ফ্রক ও ড্রেস';
    case 'chit kapor':
    case 'chit kapor (fabric)':
      return 'ছিট কাপড়';
    case 'cotton':
    case 'cotton fabric':
      return 'সুতি কাপড়';
    case 'poplin':
      return 'পপলিন';
    case 'voile':
      return 'ভয়েল';
    case 'georgette':
      return 'জর্জেট';
    case 'linen fabric':
      return 'লিনেন কাপড়';
    case 'print fabric':
      return 'প্রিন্ট কাপড়';
    default:
      return name;
  }
}

export function getParentCategorySearchKeywords(parentCategory: ParentCategory): string {
  switch (parentCategory) {
    case 'MALE':
      return 'male men gents পুরুষ জেন্টস মেনস';
    case 'FEMALE':
      return 'female women ladies মহিলা নারী লেডিস';
    case 'BOYS':
      return 'boys boy ছেলে ছেলেদের বয়েজ';
    case 'GIRLS':
      return 'girls girl মেয়ে মেয়ে মেয়েদের মেয়েদের গার্লস';
    case 'KIDS':
      return 'kids child children শিশু বাচ্চা কিডস';
    case 'FABRIC':
      return 'fabric cloth chit kapor gauge goj gaj gira yard bolt cut ছিট কাপড় ছিট কাপড় গজ গিরা গজ কাপড় থান';
    default:
      return '';
  }
}
