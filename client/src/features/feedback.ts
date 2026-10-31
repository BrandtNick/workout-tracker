import {useToast} from '@chakra-ui/react';
import type {UseToastOptions} from '@chakra-ui/react';

export const useFeedback = () => {
  const toast = useToast();
  return (options: UseToastOptions) => {
    const id = 'workout-feedback';
    if (toast.isActive(id)) toast.update(id, {...options, duration: 2500});
    else toast({...options, id, duration: 2500});
  };
};
