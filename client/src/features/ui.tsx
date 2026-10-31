import React from 'react';
import {Alert, AlertIcon, Box, Button, ButtonProps, FormControl, FormLabel, Heading, Input, InputProps, Text} from '@chakra-ui/react';

import {tones} from './palette';
export const Action = (props: ButtonProps) => (
  <Button variant='outline' borderColor='whiteAlpha.400' borderRadius='4px' minHeight='44px'
    color='gray.100' _hover={{bg: 'rgba(90,158,208,0.12)', borderColor: tones.blue}}
    _focusVisible={{boxShadow: `0 0 0 2px ${tones.blue}`}} {...props} />
);
export const Quiet = (props: ButtonProps) => (
  <Button variant='ghost' color={tones.date} borderRadius='4px' minHeight='44px' fontWeight='medium'
    _hover={{bg: 'whiteAlpha.50', color: tones.heading}} {...props} />
);
export const Field = ({label, ...props}: InputProps & {label: string}) => {
  const id = React.useId();
  return (
    <FormControl>
      <FormLabel htmlFor={id} color={tones.label} fontSize='xs' letterSpacing='0.06em' mb='2'>{label.toUpperCase()}</FormLabel>
      <Input id={id} variant='flushed' borderColor={tones.border} focusBorderColor={tones.blue}
        minHeight='44px' borderRadius='0' {...props} />
    </FormControl>
  );
};
export const SectionTitle = ({children}: {children: React.ReactNode}) => (
  <Heading size='md' color={tones.heading}>{children}</Heading>
);
export const ErrorNotice = ({error}: {error: unknown}) => (
  <Alert status='error' borderRadius='4px' my='4'><AlertIcon />
    <Text>{error instanceof Error ? error.message : 'Unable to load this information. Please try again.'}</Text>
  </Alert>
);
export const Page = ({children, narrow = false}: {children: React.ReactNode; narrow?: boolean}) => (
  <Box as='main' width='100%' maxWidth={narrow ? '720px' : '1100px'} mx='auto'
    px={{base: 4, md: 8}} pt={{base: 6, md: 10}} pb='calc(120px + env(safe-area-inset-bottom))'>{children}</Box>
);
